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
* Tells the service worker when a script changes the address of a frame without a request.
* The browser reports that only for the page in the address bar, unless an extension has the
* permission to read the browsing history. historyListener.js does the rest.
*/
(function () {
    if (window === window.top || !window.navigation) return;

    const getAddress = () => location.href.split("#", 1)[0];
    let last = getAddress();

    navigation.addEventListener("currententrychange", () => {
        const address = getAddress();
        // A jump inside of the page is left alone, as in the address bar.
        if (address === last) return;

        last = address;
        if (!/[?#=]/.test(location.href)) return;
        try {
            chrome.runtime.sendMessage({function: "frameAddressChanged", params: [location.href]}).catch(() => {});
        } catch (error) { /* the add-on was updated or removed */ }
    });
})();
