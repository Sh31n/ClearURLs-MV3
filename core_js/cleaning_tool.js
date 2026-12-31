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
/**
* Load only when document is ready
*/
(function() {
    setText();
    document.getElementById('cleaning_tool_btn').onclick = cleanURLs;
})();

// The tool explains this many URLs, more would only be a long page.
const MAX_REPORTS = 20;

function send(name, ...params) {
    return browser.runtime.sendMessage({function: name, params}).then(({response}) => response);
}

/**
* This function cleans all URLs line by line in the textarea.
*/
async function cleanURLs() {
    const urls = document.getElementById('dirtyURLs').value.split('\n');

    try {
        const cleaned = await Promise.all(urls.map(url => send("pureCleaning", url)));
        document.getElementById('cleanURLs').value = cleaned.join('\n');

        const reports = await Promise.all([...new Set(urls)].slice(0, MAX_REPORTS).map(url => send("explainCleaning", url)));
        document.getElementById('reports').replaceChildren(...reports.filter(Boolean).map(showReport));
    } catch (error) {
        handleError(error);
    }
}

function createElement(tag, className, ...children) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    element.append(...children);
    return element;
}

/**
* Show what was removed from a URL, by which rule, and what is left.
*/
function showReport({cleaned, steps, site, isSigned, remaining}) {
    const card = createElement('article', 'report', createElement('h5', '', cleaned));

    const removed = steps.map(step => createElement('li', `report-${step.type}`,
        createElement('code', '', step.text), ' ', createElement('span', 'report-rule', describeStep(step))));
    card.append(createElement('h6', '', translate('report_removed')),
        removed.length ? createElement('ul', 'list-unstyled', ...removed) : createElement('p', '', translate('report_nothing_removed')));

    card.append(createElement('h6', '', translate('report_remaining')));
    if (isSigned) card.append(createElement('p', '', translate('report_signed')));
    if (!remaining.length) card.append(createElement('p', '', translate('report_nothing_left')));

    card.append(createElement('ul', 'list-unstyled', ...remaining.map(({name, value, canBeRule}) => {
        const entry = createElement('li', '', createElement('code', '', value === '' ? name : `${name}=${value}`));
        if (canBeRule && !isSigned) {
            entry.append(' ');
            if (site) entry.append(createRuleButton(translate('report_remove_here', site), `${name}@${site}`, false), ' ');
            entry.append(createRuleButton(translate('report_remove_everywhere'), name, true));
        }
        return entry;
    })));
    return card;
}

function describeStep({type, rule, source}) {
    if (type !== "removed") return translate(`report_${type}`, source);
    if (source === "own") return translate('report_rule_own');
    return translate(source === "global" ? 'report_rule_global' : 'report_rule_site', rule, source);
}

/**
* A button that adds a rule and cleans again. A rule for all sites can break pages, so it asks once.
*/
function createRuleButton(text, rule, needsConfirmation) {
    const button = createElement('button', `btn btn-sm ${needsConfirmation ? 'btn-secondary' : 'btn-success'}`, text);
    button.type = "button";
    button.onclick = async () => {
        if (needsConfirmation && button.textContent === text) {
            button.textContent = translate('popup_html_statistics_reset_confirm');
            setTimeout(() => { button.textContent = text; }, 4000);
            return;
        }
        try {
            const rules = await send("addOwnRule", rule);
            if (rules === null) button.replaceWith(translate('own_rules_wrong'));
            else await cleanURLs();
        } catch (error) {
            handleError(error);
        }
    };
    return button;
}

/**
* Translate a string with the i18n API.
*
* @param {string} string           Name of the attribute used for localization
* @param {string[]} placeholders   Array of placeholders
*/
function translate(string, ...placeholders)
{
    return browser.i18n.getMessage(string, placeholders);
}

/**
* Set the text for the UI.
*/
function setText()
{
    document.title = translate('cleaning_tool_page_title');
    document.getElementById('page_title').textContent = translate('cleaning_tool_page_title');
    document.getElementById('cleaning_tool_description').textContent = translate('cleaning_tool_description');
    document.getElementById('cleaning_tool_btn').textContent = translate('cleaning_tool_btn');
    document.getElementById('cleaning_tool_dirty_urls_label').textContent = translate('cleaning_tool_dirty_urls_label');
    document.getElementById('cleaning_tool_clean_urls_label').textContent = translate('cleaning_tool_clean_urls_label');
}

function handleError(error) {
    console.log(`Error: ${error}`);
}
