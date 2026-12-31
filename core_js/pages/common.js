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
* What all pages of the add-on share. Loaded before the script of the page.
*/
globalThis.browser ??= chrome;

/**
 * Translate a string with the i18n API.
 *
 * @param {string} name             Name of the attribute used for localization
 * @param {string[]} placeholders   Array of placeholders
 */
function translate(name, ...placeholders) {
    return browser.i18n.getMessage(name, placeholders);
}

function handleError(error) {
    console.error(`[ClearURLs] Error: ${error}`);
}

/**
 * Save a file. A link needs no permission.
 */
function saveFile(blob, name) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

document.getElementById("version").textContent = browser.runtime.getManifest().version;
