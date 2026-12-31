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
* Runs in the world of the page: Yandex must not count clicks on links.
*/
(function () {
    "use strict";

    try {
        Object.defineProperty(window, '_borschik', {
            value: function() { return false; },
            writable: false,
            configurable: false
        });
    } catch (e) {
        console.debug('ClearURLs: Failed to hook _borschik property', e);
    }
})();
