/*
 * ClearURLs
 * Copyright (c) 2017-2025 Kevin Röbert
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Lesser General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU Lesser General Public License for more details.
 *
 * You should have received a copy of the GNU Lesser General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 */

/*jshint esversion: 11 */
/*
* This script is responsible for the popup.
*/

// Switch in the popup -> name in the storage
const SWITCHES = {
    globalStatus: "globalStatus",
    logging: "loggingStatus",
    tabcounter: "badgedStatus",
    statistics: "statisticsStatus"
};

const THEME_ICONS = {
    dark: "M16.500 12A7 7 0 0 1 8 3.500a7 7 0 1 0 8.500 8.500Z",
    light: "M10 6.500a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7ZM10 1.500v1.700m0 13.600v1.700M1.500 10h1.700m13.600 0h1.700M4 4l1.200 1.200m9.600 9.600L16 16m0-12-1.200 1.200m-9.600 9.600L4 16"
};

const byId = id => document.getElementById(id);

/**
 * Call a function of the background script.
 */
async function call(name, ...params) {
    return (await browser.runtime.sendMessage({function: name, params}))?.response;
}

/**
 * Translate a string with the i18n API.
 *
 * @param {string} name Name of the attribute used for localization
 * @param {string} [placeholder]
 */
function translate(name, placeholder) {
    return browser.i18n.getMessage(name, placeholder);
}

/**
 * Set the translated text and, if there is one, the tooltip.
 */
function injectText(id, name) {
    byId(id).textContent = translate(name);
    const tooltip = translate(name + "_title").trim();
    if (tooltip) byId(id).title = tooltip;
}

/**
 * Set the text for the UI.
 */
function setText() {
    byId("config_section").setAttribute("aria-label", translate("popup_html_configs_head"));
    injectText("configs_switch_filter", "popup_html_configs_switch_filter");
    injectText("configs_switch_site", "popup_html_configs_switch_site");
    injectText("configs_switch_log", "popup_html_configs_switch_log");
    injectText("configs_switch_badges", "popup_html_configs_switch_badges");
    injectText("configs_switch_statistics", "configs_switch_statistics");
    injectText("statistics_head", "popup_html_statistics_head");
    injectText("statistics_elements", "popup_html_statistics_elements");
    injectText("statistics_blocked", "popup_html_statistics_blocked");
    injectText("statistics_percentage", "popup_html_statistics_percentage");
    injectText("reset_counter_btn", "popup_html_statistics_reset_button");
    injectText("loggingPage", "popup_html_log_head");
    injectText("cleaning_tools", "popup_html_cleaning_tool");
    injectText("settings", "popup_html_settings");
}

function showTheme(theme) {
    const name = Object.hasOwn(THEME_ICONS, theme) ? theme : "dark";
    const text = translate("popup_html_theme_" + name);
    document.documentElement.dataset.theme = name;
    byId("theme").title = text;
    byId("theme").setAttribute("aria-label", text);
    byId("theme_icon").setAttribute("d", THEME_ICONS[name]);
}

/**
 * Get the numbers and show them.
 */
async function showStatistics() {
    const [total, cleaned, since] = await Promise.all(
        ["totalCounter", "cleanedCounter", "statisticsSince"].map(name => call("getData", name)));
    const percentage = total > 0 ? Math.min(100, cleaned / total * 100) : 0;
    const digits = percentage > 0 && Number(percentage.toFixed(3)) < 10 ? 3 : 1;
    const isOn = byId("statistics").checked;
    // Without the date of the beginning the popup only says what is certain.
    const start = translate(since.exact ? "statistics_since" : "statistics_since_before",
        new Date(since.time).toLocaleDateString("en-GB", {day: "numeric", month: "short", year: "numeric"}));

    byId("statistic_section").classList.toggle("off", !isOn);
    byId("statistics_since").textContent = isOn ? start : translate("statistics_paused", start);
    byId("statistics_total_elements").textContent = total.toLocaleString("en-US");
    byId("statistics_value").textContent = cleaned.toLocaleString("en-US");
    byId("statistics_value_global_percentage").textContent = percentage.toFixed(digits) + "%";
    byId("progress_blocked").style.width = cleaned > 0 ? `max(2px, ${percentage}%)` : "0";
    byId("progress").setAttribute("aria-label", byId("statistics_value_global_percentage").textContent);
}

/**
 * The button for the log is only there while the log is on.
 */
function showLogButton() {
    byId("loggingPage").hidden = !byId("logging").checked;
    document.querySelector(".buttons").classList.toggle("odd", byId("loggingPage").hidden);
}

async function changeSwitch(id) {
    await call("setData", SWITCHES[id], byId(id).checked);
    if (id === "logging") showLogButton();
    if (id === "statistics") await showStatistics();
}

/**
 * Show the switch for the site of the current page, if it has one.
 */
async function initSiteSwitch() {
    const [tab] = await browser.tabs.query({active: true, currentWindow: true});
    const show = status => {
        byId("site_section").hidden = !status;
        if (!status) return;

        byId("siteStatus").checked = status.enabled;
        byId("site_name").textContent = status.site;
    };

    if (!tab || !tab.url) return;
    show(await call("getSiteStatus", tab.url));

    byId("siteStatus").onchange = () => call("setSiteStatus", tab.url, byId("siteStatus").checked)
        .then(show).catch(handleError);
}

let resetTimer = null;

/**
 * Reset the global statistic. The first click only asks.
 */
async function resetStatistics() {
    const isSure = resetTimer !== null;
    const endQuestion = () => {
        clearTimeout(resetTimer);
        resetTimer = null;
        byId("reset_counter_btn").textContent = translate("popup_html_statistics_reset_button");
    };

    if (isSure) {
        endQuestion();
        await call("resetStatistics");
        await showStatistics();
    } else {
        byId("reset_counter_btn").textContent = translate("popup_html_statistics_reset_confirm");
        resetTimer = setTimeout(endQuestion, 4000);
    }
}

function handleError(error) {
    console.error(`[ClearURLs] Error: ${error}`);
}

async function initPopup() {
    setText();
    showTheme(await call("getData", "theme"));

    for (const [id, name] of Object.entries(SWITCHES)) {
        byId(id).checked = await call("getData", name);
        byId(id).onchange = () => changeSwitch(id).catch(handleError);
    }
    for (const [id, page] of Object.entries({loggingPage: "log", settings: "settings", cleaning_tools: "cleaningTool"})) {
        byId(id).href = browser.runtime.getURL(`html/${page}.html`);
    }
    byId("reset_counter_btn").onclick = () => resetStatistics().catch(handleError);
    byId("theme").onclick = () => {
        const theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
        showTheme(theme);
        call("setData", "theme", theme).catch(handleError);
    };

    showLogButton();
    await Promise.all([showStatistics(), initSiteSwitch()]);
}

// Shown at once in its final size. Also after an error, an empty popup would tell nothing.
initPopup().catch(handleError).finally(() => { document.body.hidden = false; });
