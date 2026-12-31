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
* The browser opens html/redirect.html instead of a tracking redirection, with the
* original URL behind "?u=". The target in it is escaped, so it is read here.
*/
(async function () {
    const url = window.location.href.split("?u=").slice(1).join("?u=");
    if (!/^https?:/i.test(url)) return;

    const {response} = await chrome.runtime.sendMessage({function: "resolveRedirect", params: [url]});
    if (/^https?:/i.test(response)) window.location.replace(response);
})();
