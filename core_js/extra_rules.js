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
* Rules of this version, in addition to the ClearURLs catalog. They have the same format and are
* merged when the rules are used, so an update of the catalog from the server does not remove them.
*
* A provider with the name of one in the catalog extends it, with the URL pattern of the catalog.
* Names for all sites are only here if they belong to one known tracking or advertising system.
*/
const EXTRA_RULES = {
    providers: {
        globalRules: {
            urlPattern: ".*",
            rules: [
                // Google Ads
                "gbraid", "wbraid", "gad_source", "gad_campaignid", "gclsrc",
                // TikTok, Yandex, LinkedIn, Beehiiv
                "ttclid", "ysclid", "li_fat_id", "_bhlid",
                // Branch
                "_branch_match_id", "_branch_referrer",
                // HubSpot
                "_hsmi", "hsa_(?:acc|ad|cam|grp|kw|la|mt|net|ol|src|tgt|ver)",
                // Piano (AT Internet)
                "at_(?:medium|campaign|campaign_type|custom[0-9]|format|link_id|link_origin|link_type|ptr_name|bbc_team)",
                // Matomo and Piwik
                "(?:pk|piwik)_(?:campaign|cid|content|keyword|kwd|medium|source)"
            ],
            // Click numbers of affiliate networks: CJ, Impact
            referralMarketing: ["cjevent", "irclickid", "irgwc"],
            exceptions: [
                // The server adds the parameters again, so the page never opens: ClearURLs/Rules 360 and 356.
                "^https?:\\/\\/(?:[a-z0-9-]+\\.)*?ssa\\.gov\\/myaccount",
                "^https?:\\/\\/(?:[a-z0-9-]+\\.)*?amazon(?:\\.[a-z]{2,}){1,}\\/(?:-\\/[a-z]{2}\\/)?spr\\/returns\\/"
            ]
        },
        amazon: {
            urlPattern: "^https?:\\/\\/(?:[a-z0-9-]+\\.)*?amazon(?:\\.[a-z]{2,}){1,}",
            exceptions: [
                "^https?:\\/\\/(?:[a-z0-9-]+\\.)*?amazon(?:\\.[a-z]{2,}){1,}\\/(?:-\\/[a-z]{2}\\/)?spr\\/returns\\/"
            ]
        },
        facebook: {
            urlPattern: "^https?:\\/\\/(?:[a-z0-9-]+\\.)*?facebook\\.com",
            // Files need eav and paipv: ClearURLs/Rules 357.
            exceptions: ["^https?:\\/\\/(?:[a-z0-9-]+\\.)*?facebook\\.com\\/download\\/"]
        },
        instagram: {
            urlPattern: "^https?:\\/\\/(?:[a-z0-9-]+\\.)*?instagram\\.com",
            rules: ["igsi", "stkn", "exln"]
        },
        threads: {
            urlPattern: "^https?:\\/\\/(?:[a-z0-9-]+\\.)*?threads\\.(?:com|net)\\/",
            rules: ["xmt", "igshid", "igsh"]
        },
        "tiktok.com": {
            urlPattern: "^https?:\\/\\/(?:[a-z0-9-]+\\.)*?tiktok\\.com",
            rules: ["is_from_webapp", "sender_device", "sender_web_id", "share_link_id", "share_item_id", "tt_from"]
        },
        twitter: {
            urlPattern: "^https?:\\/\\/(?:[a-z0-9-]+\\.)*?twitter.com",
            rules: ["cxt"]
        },
        // The catalog only knows twitter.com. Same names and exception as there.
        "x.com": {
            urlPattern: "^https?:\\/\\/(?:[a-z0-9-]+\\.)*?x\\.com\\/",
            rules: ["(?:ref_?)?src", "s", "cn", "ref_url", "t", "cxt"],
            exceptions: ["^https?:\\/\\/(?:www\\.)?x\\.com\\/i\\/redirect"]
        },
        youtube: {
            urlPattern: "^https?:\\/\\/(?:[a-z0-9-]+\\.)*?(youtube\\.com|youtu\\.be)",
            rules: ["embeds_[a-z_]+", "source_ve_path"]
        },
        trendyol: {
            urlPattern: "^https?:\\/\\/(?:[a-z0-9-]+\\.)*?trendyol\\.com\\/",
            rules: ["tyutm_[a-z_]+", "adjust_(?:t|campaign|adgroup|creative)"]
        },
        hepsiburada: {
            urlPattern: "^https?:\\/\\/(?:[a-z0-9-]+\\.)*?hepsiburada\\.com\\/",
            rules: ["wt_[a-z0-9_.]+"]
        },
        temu: {
            urlPattern: "^https?:\\/\\/(?:[a-z0-9-]+\\.)*?temu\\.com\\/",
            rules: ["_x_[a-z0-9_]+", "refer_page_(?:name|id|sn)"]
        }
    }
};

/**
 * Return the providers of a catalog together with the extra ones. The catalog itself is not changed.
 */
function withExtraRules(catalogProviders) {
    const merged = {...catalogProviders};

    for (const [name, extra] of Object.entries(EXTRA_RULES.providers)) {
        const known = Object.prototype.hasOwnProperty.call(catalogProviders, name) ? catalogProviders[name] : null;
        if (known === null) {
            merged[name] = extra;
            continue;
        }

        merged[name] = {...known};
        for (const key of ["rules", "referralMarketing", "exceptions"]) {
            if (extra[key]) merged[name][key] = [...new Set([...(known[key] || []), ...extra[key]])];
        }
    }

    return merged;
}
