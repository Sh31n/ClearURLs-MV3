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
* Names that other sites use for something else are only here for the site where they are tracking.
* Chosen and written by hand. No list of another project is copied.
*
* The browser refuses expressions that need too much memory. A redirection without a network rule
* sends every page of the site over html/redirect.html, a name or a site without one is not cleaned
* before the request. Therefore long lists are split. tests/browser/features.cjs checks all of them.
*/

/**
 * URL pattern for sites and their subdomains. ".*" at the end stands for all top-level domains.
 */
function onSites(...hosts) {
    const names = hosts.map(host => host.replace(/\.\*$/, "(?:\\.[a-z]{2,}){1,}").replace(/\.(?=[a-z0-9])/g, "\\."));
    return `^https?:\\/\\/(?:[a-z0-9-]+\\.)*?${names.length === 1 ? names[0] : `(?:${names.join("|")})`}\\/`;
}

/**
 * Redirection with the target in one parameter.
 *
 * @param {String} start        expression for the URL up to the query
 * @param {String} name         name of the parameter
 */
function wrapper(start, name) {
    return `^https?:\\/\\/${start}\\?(?:[^#]*&)?${name}=(https?(?::|%3A)[^&#]+)`;
}

const EXTRA_RULES = {
    providers: {
        globalRules: {
            urlPattern: ".*",
            rules: [
                // Google Ads, Search Ads 360, AMP
                "gbraid", "wbraid", "gad", "gad_source", "gad_campaignid", "gclsrc", "_gac",
                "ds_(?:ag|c|e|k|kids?|rl|a_[a-z]+|e_[a-z_]+)", "usqp",
                // Click numbers of Microsoft, TikTok, Yandex, LinkedIn, Snapchat, Reddit, Pinterest, Quora, Taboola,
                // Outbrain, Nextdoor, Spotify, Yahoo, Seznam, Telegram, LINE, Beehiiv
                "msockid", "ttclid", "ysclid", "ymclid", "yadclid", "yadordid", "li_fat_id", "sccid", "rdt_cid", "epik",
                "qclid", "tblci", "dicbo", "obOrigUrl", "ndclid", "spclid", "vmcid", "sznclid", "tgclid", "ldtag_cl", "_bhlid",
                // Facebook, Instagram, X, TikTok
                "fb_comment_id", "fbadid", "mibextid", "igsh", "igshid",
                "tw_(?:adid|campaign|content|kwdid|medium|profile_id|source|term)", "tt_(?:medium|content)",
                // Yahoo
                "guccounter", "guce_referrer(?:_sig)?",
                // Branch, AppsFlyer, Adjust. Names that say what an app has to open are not here.
                "_branch_match_id", "_branch_referrer",
                "af_(?:ad|ad_id|adset|adset_id|c_id|channel)", "af_(?:click_lookback|siteid|sub[1-5]|sub_siteid)",
                "af_(?:viewthrough_lookback|xp)",
                "is_retargeting", "adjust_(?:adgroup|campaign|creative|label|referrer|tracker|tracker_limit)",
                "adj_(?:adgroup|campaign|creative|label)", "gps_adid",
                // HubSpot
                "_hsmi", "hsa_(?:acc|ad|cam|grp|kw|la|mt|net|ol|src|tgt|ver)",
                // Piano (AT Internet, Cxense)
                "at_(?:audience|campaign|campaign_type|channel|creation)", "at_(?:custom[0-9]+|detail_placement|emailtype|format)",
                "at_(?:general_placement|identifier|link|link_id)", "at_(?:link_origin|link_type|medium|network|platform)",
                "at_(?:ptr_name|bbc_team|recipient_id|recipient_list)", "at_(?:send_date|term|type|variant)",
                "xtor", "cx_(?:artPos|click|recsOrder|recsWidget)",
                // Matomo and Piwik
                "(?:pk|piwik)_(?:campaign|cid|content|cpn|keyword|kwd|medium|source|vid)",
                "matomo_(?:campaign|cid|content|group|keyword|kwd|medium|placement|source)",
                // Adobe
                "s_kwcid", "ef_id", "s_campaign", "adobe_mc(?:_ref|_sdid)?",
                // Comscore, Webtrends, Acoustic, Marin, Skai, GoDataFeed, Wicked Reports, Klar, Baidu Tongji
                "ns_(?:campaign|fee|linkname|mchannel|source)", "wt\\.[a-z0-9_]+", "cm_(?:cr|me|mmc|mmca[0-9]{1,2}|re|sp)",
                "mkwid", "pcrid", "kclickid", "gdf(?:fms|ms|trk|fi)", "wickedsource", "klar_(?:adid|cpid|source)",
                "hm(?:ci|cu|kw|pl|sr)",
                // Newsletters: Salesforce, Eloqua, Dynamics, Emarsys, Klaviyo, Blueshift, Kit, MailerLite, Squarespace,
                // ActiveCampaign, Listrak, Silverpop, Dotdigital, Keap, Iterable, Bronto, Hootsuite, Attentive
                "sfmc_(?:activityid|id)", "et_(?:cid|lid|rid)", "elq(?:aid|ak|at|campaignid|track|trackid)?", "_cldee?",
                "sc_(?:customer|eh|l?lid|src|uid)", "_k[ex]", "bsft_[a-z_]+", "ck_subscriber_id", "ml_sub(?:_hash)?",
                "ss_(?:campaign_id|campaign_name|campaign_sent_date|email_id|source)", "vgo_ee",
                "trk_(?:contact|module|msg|sid)", "sp(?:JobID|MailingID|ReportId|UserID)", "dm_i", "inf_contact_key",
                "iterable(?:CampaignId|MessageId|TemplateId)", "_bta_(?:c|tid)", "hss_channel", "hootPostID",
                "sms_(?:click|source|uph)",
                // Segmentify, Personaclick, Mindbox, myTarget, NewsBreak, DPG Media, AD EBiS and other advertising systems
                "_sgm_(?:action|campaign|pinned|source|term)", "personaclick_(?:input|search)_query",
                "mindbox-(?:click-id|message-key)", "mt_(?:adset|campaign|click_id|creative|link_id|medium|network|sub[1-5])",
                "nb_(?:adid|aname|asize|atype|cid|expid_meta)", "nb_(?:mtype|partner_name|partner_shared_id)",
                "nb_(?:pid|placement|platform|product_sku)",
                "dpg_(?:campaign|content|medium|source)", "ebis(?:AdID|Other[1-5])", "adsterra_(?:clid|placement_id)",
                "aiad_clid", "unicorn_click_id", "rtkcid", "uclick(?:hash)?", "bemobdata", "_zucks_suid", "famad_xuid", "erid",
                "spot_im_redirect_source", "analytics_(?:context|trace_id)",
                // Other endings of the usual campaign names
                "utm_[a-z0-9_-]+", "(?:int|itm)_(?:audience|campaign|channel|content|medium|source|term)"
            ],
            // Affiliate networks: CJ, Impact, Awin, ShareASale, Rakuten, Tradedoubler, Admitad, Ascend, Partnerize, Refersion, Dub
            referralMarketing: ["cjevent", "cjdata", "irclickid", "irgwc", "ir_(?:adid|campaignid|partnerid)", "awc", "zanpid",
                "sscid", "ran(?:EAID|MID|SiteID)", "tduid", "dub_id", "admitad_uid", "pjclid", "x-clickref", "rfsn(?:_cn)?",
                "external_click_id"],
            exceptions: [
                // The server adds the parameters again, so the page never opens: ClearURLs/Rules 360 and 356.
                "^https?:\\/\\/(?:[a-z0-9-]+\\.)*?ssa\\.gov\\/myaccount",
                "^https?:\\/\\/(?:[a-z0-9-]+\\.)*?amazon(?:\\.[a-z]{2,}){1,}\\/(?:-\\/[a-z]{2}\\/)?spr\\/returns\\/"
            ]
        },

        // Large shops
        amazon: {
            urlPattern: "^https?:\\/\\/(?:[a-z0-9-]+\\.)*?amazon(?:\\.[a-z]{2,}){1,}",
            rules: ["hv(?:adid|bmt|campaign|dev|dvcmdl|expln|locint|locphy|netw|ocijid|pone|pos|ptwo|qmt|rand|targid)",
                "hydadcr", "adgrpid", "mcid", "linkId", "geniuslink", "asc_(?:campaign|refurl|source)", "lp_(?:context_)?asin",
                "store_ref", "ingress", "visitId", "plattr", "ts_id", "ufe", "vtr", "muClientName", "bitCampaignCode",
                "shoppingPortalEnabled", "isDramIntegrated"],
            referralMarketing: ["AssociateTag"],
            exceptions: [
                "^https?:\\/\\/(?:[a-z0-9-]+\\.)*?amazon(?:\\.[a-z]{2,}){1,}\\/(?:-\\/[a-z]{2}\\/)?spr\\/returns\\/"
            ],
            // Sponsored products. The target is a path on the same site.
            redirectRules: ["sspa\\/click", "gp\\/slredirect\\/picassoRedirect\\.html[^?#]*"].map((page, i) => ({
                id: "amazon-sponsored-" + i,
                match: {
                    regex: `^https?:\\/\\/((?:www\\.)?amazon\\.[a-z.]+)\\/(?:-\\/[a-z]+\\/)?${page}\\?(?:[^#]*&)?url=((?:\\/|%2F)[^&#]+)`,
                    caseSensitive: false
                },
                preprocessors: [{type: "urlDecode", inputs: [2]}],
                replacePattern: "https://§1§§2§"
            }))
        },
        ebay: {
            urlPattern: onSites("ebay.*"),
            rules: ["mkcid", "mkevt", "ssspo", "ssrc", "ssuid", "widget_ver", "media"],
            referralMarketing: ["mkrid", "campid", "customid", "toolid"]
        },
        aliexpress: {
            urlPattern: onSites("aliexpress.*"),
            rules: ["algo_exp_id", "utparam-url", "pdp_npi", "curPageLogUid"]
        },
        trendyol: {
            urlPattern: onSites("trendyol.com"),
            rules: ["tyutm_[a-z_]+", "adjust_(?:t|campaign|adgroup|creative)", "link_(?:userID|contentid)"]
        },
        hepsiburada: {
            urlPattern: onSites("hepsiburada.com"),
            rules: ["wt_[a-z0-9_.]+", "ftid", "url_src", "shortlink", "trackingId"]
        },
        n11: {
            urlPattern: onSites("n11.com"),
            rules: ["(?:pfx|adj)[a-z0-9_]*", "adBidding", "referer"]
        },
        teknosa: {
            urlPattern: onSites("teknosa.com"),
            rules: ["adp_[co]id", "aid", "campid", "cid", "crid", "plid"]
        },
        mediamarkt: {
            urlPattern: onSites("mediamarkt.*"),
            rules: ["rbtc"]
        },
        vodafone: {
            urlPattern: onSites("vodafone.com.tr"),
            rules: ["tracking_cid"]
        },
        getir: {
            urlPattern: onSites("getir.com"),
            rules: ["shortlink", "source_caller", "af_reengagement_window", "pid", "c"]
        },
        // Which box of the home page was clicked.
        "Turkish travel and news": {
            urlPattern: onSites("obilet.com", "enuygun.com", "milliyet.com.tr"),
            rules: ["ref"]
        },
        temu: {
            urlPattern: onSites("temu.com"),
            rules: ["_x_[a-z0-9_]+", "_oak_[a-z0-9_]+", "refer_page_(?:name|id|sn|el_sn)", "refer_share_[a-z_]+", "refer_source",
                "_p_(?:jump_id|rfs)", "_bg_fs", "adg_ctx", "mrk_rec", "freesia_scene", "from_share"]
        },
        shein: {
            urlPattern: onSites("shein.*"),
            rules: ["src_(?:module|identifier|tab_page_id)", "ici", "url_from"]
        },
        // The catalog only knows some countries.
        "shopee.*": {
            urlPattern: onSites("shopee.*"),
            rules: ["sp_atk", "xptdk", "publish_id", "stm_(?:medium|source)"]
        },
        lazada: {
            urlPattern: onSites("lazada.*"),
            rules: ["mkttid", "laz_trackid", "trafficFrom", "acm"]
        },
        daraz: {
            urlPattern: onSites("daraz.*"),
            rules: ["spm", "scm", "acm", "clickTrackInfo", "algArgs", "abbucket"]
        },
        "tmall.com": {
            urlPattern: onSites("tmall.com"),
            rules: ["union_lens", "xId", "ptl"]
        },
        "taobao.com": {
            urlPattern: onSites("taobao.com"),
            rules: ["union_lens", "xId", "ptl", "app_pvid", "traceId"]
        },
        flipkart: {
            urlPattern: onSites("flipkart.com"),
            rules: ["_refId", "pageUID", "pwsvid", "otracker[0-9]?"],
            referralMarketing: ["affid", "affExtParam[0-9]?"]
        },
        "target.com": {
            urlPattern: onSites("target.com"),
            rules: ["AFID", "CPNG", "LNM", "fndsrc"]
        },
        samsung: {
            urlPattern: "^https?:\\/\\/(?:www\\.)?samsung\\.com\\/",
            rules: ["cid"]
        },
        "apple.com": {
            urlPattern: onSites("apple.com"),
            rules: ["itsct", "itscg"]
        },
        "apple.com campaigns": {
            urlPattern: "^https?:\\/\\/(?:www\\.)?apple\\.com\\/",
            rules: ["afid", "cid"]
        },
        "apps.apple.com": {
            urlPattern: onSites("apps.apple.com"),
            rules: ["ct", "pt"],
            referralMarketing: ["at"]
        },
        "dell.com": {
            urlPattern: onSites("dell.com"),
            rules: ["gacd"]
        },
        "gog.com": {
            urlPattern: onSites("gog.com"),
            referralMarketing: ["pp"]
        },
        "playstation.com": {
            urlPattern: onSites("playstation.com"),
            rules: ["emcid"]
        },
        // Links in e-mails: message, template, country and language of the receiver.
        "paypal.com": {
            urlPattern: onSites("paypal.com"),
            rules: ["unptid", "unp_tpcid", "ppid", "cnac", "rsta", "pgrp", "link_ref"]
        },
        "uber.com": {
            urlPattern: onSites("uber.com"),
            rules: ["uclick_id"]
        },
        "humblebundle.com": {
            urlPattern: onSites("humblebundle.com"),
            rules: ["mcID", "linkID"]
        },

        // Social networks, video and music
        facebook: {
            urlPattern: onSites("facebook.com"),
            rules: ["rdid", "share_url", "extid", "nav_(?:ref|source)", "acontext", "external_ref", "gd_impression_id", "store_visit_source"],
            // Files need eav and paipv: ClearURLs/Rules 357.
            exceptions: ["^https?:\\/\\/(?:[a-z0-9-]+\\.)*?facebook\\.com\\/download\\/"]
        },
        instagram: {
            urlPattern: onSites("instagram.com"),
            rules: ["igsi", "stkn", "exln", "ig_rid", "xtok", "ndid", "dlrf", "psln", "cplk", "rpxt", "srtk", "obrf", "mdxt", "vrfl", "click_source"]
        },
        threads: {
            urlPattern: onSites("threads.com", "threads.net"),
            rules: ["xmt", "slof"],
            redirections: [wrapper("l\\.threads\\.(?:com|net)\\/", "u")]
        },
        "tiktok.com": {
            urlPattern: onSites("tiktok.com"),
            rules: ["is_from_webapp", "sender_device", "sender_web_id", "share_link_id", "share_item_id", "tt_from",
                "ug_btm", "sec_user_id", "share_(?:app|author)_id", "share_region", "social_share_type", "referer_(?:url|video_id)",
                "refer", "embed_source", "enter_method", "web_id"],
            redirectRules: [{
                id: "tiktok-link",
                match: {regex: "^https?:\\/\\/www\\.tiktok\\.com\\/link\\/v2\\/?\\?(?:[^#]*&)?target=([^&#]+)", caseSensitive: false},
                preprocessors: [{type: "urlDecode", inputs: [1]}],
                defaultScheme: "https"
            }]
        },
        twitter: {
            urlPattern: onSites("twitter.com"),
            rules: ["cxt"]
        },
        // The catalog only knows twitter.com. Same names and exception as there.
        "x.com": {
            urlPattern: onSites("x.com"),
            rules: ["(?:ref_?)?src", "s", "cn", "ref_url", "t", "cxt"],
            exceptions: ["^https?:\\/\\/(?:www\\.)?x\\.com\\/i\\/redirect"]
        },
        LinkedIn: {
            urlPattern: onSites("linkedin.com"),
            rules: ["rcm", "trk[a-z]*", "trackingCode", "alternateChannel", "eBP", "mcid", "upsellOrderOrigin",
                "original_?referer"]
        },
        reddit: {
            urlPattern: onSites("reddit.com"),
            rules: ["entry_point", "target_user", "post_index", "post_fullname"]
        },
        "tumblr.com": {
            urlPattern: onSites("tumblr.com"),
            rules: ["source"],
            // The address of a picture for the share dialog.
            exceptions: ["^https?:\\/\\/(?:[a-z0-9-]+\\.)*?tumblr\\.com\\/(?:share|widgets)\\/"]
        },
        "quora.com": {
            urlPattern: onSites("quora.com"),
            rules: ["share", "al_imp", "ch", "oid", "srid", "target_type"]
        },
        youtube: {
            urlPattern: "^https?:\\/\\/(?:[a-z0-9-]+\\.)*?(youtube\\.com|youtu\\.be)",
            rules: ["embeds_[a-z_]+", "source_ve_path"]
        },
        "bilibili.com": {
            urlPattern: onSites("bilibili.com"),
            rules: ["track_?id", "caid", "resource_id", "request_id", "(?:linked_)?creative_id", "from_spm_?id", "csource", "spmid",
                "native_mode"]
        },
        "deezer.com": {
            urlPattern: onSites("deezer.com"),
            rules: ["deferredFl"]
        },
        "open.spotify.com": {
            urlPattern: onSites("open.spotify.com"),
            rules: ["pi", "dlsi", "sp_cid", "referral"]
        },
        "soundcloud.com": {
            urlPattern: "^https?:\\/\\/(?:www\\.|m\\.|on\\.)?soundcloud\\.com\\/",
            rules: ["si", "ref", "p", "c"]
        },
        netflix: {
            urlPattern: onSites("netflix.com"),
            rules: ["trkid"]
        },
        "vk.com": {
            urlPattern: onSites("vk.com"),
            rules: ["trackcode", "recom"],
            redirections: [wrapper("vk\\.com\\/away\\.php", "to")]
        },
        // The catalog does not know these hosts.
        "vk.ru": {
            urlPattern: onSites("vk.ru", "m.vk.com"),
            rules: ["trackcode", "recom"],
            redirections: [wrapper("(?:m\\.)?vk\\.(?:com|ru)\\/away\\.php", "to")]
        },
        "ok.ru": {
            urlPattern: onSites("ok.ru"),
            redirections: [wrapper("(?:m\\.)?ok\\.ru\\/dk", "st\\.link")]
        },
        "t.me": {
            urlPattern: onSites("t.me"),
            redirections: [wrapper("t\\.me\\/iv", "url")]
        },

        // News
        bbc: {
            urlPattern: onSites("bbc.com"),
            rules: ["ocid"]
        },
        "bbc.co.uk": {
            urlPattern: onSites("bbc.co.uk"),
            rules: ["ocid"]
        },
        "nytimes.com": {
            urlPattern: onSites("nytimes.com"),
            rules: ["smid", "smtyp", "referringSource", "sgrp", "ugrp", "impression_id"]
        },
        "washingtonpost.com": {
            urlPattern: onSites("washingtonpost.com"),
            rules: ["itid"]
        },
        "bloomberg.com": {
            urlPattern: onSites("bloomberg.com"),
            rules: ["in_source", "leadSource", "sref", "srnd"]
        },
        "Dow Jones": {
            urlPattern: onSites("wsj.com", "barrons.com", "marketwatch.com"),
            rules: ["mod", "reflink"]
        },
        "dailymail.co.uk": {
            urlPattern: onSites("dailymail.co.uk", "dailymail.com"),
            rules: ["ito"]
        },
        // Conde Nast, in parts because the browser refuses long expressions.
        ...Object.fromEntries([
            ["wired.com", "newyorker.com", "vogue.com", "gq.com"],
            ["vanityfair.com", "bonappetit.com", "arstechnica.com", "pitchfork.com"],
            ["architecturaldigest.com", "teenvogue.com", "allure.com", "self.com"],
            ["glamour.com", "epicurious.com", "cntraveler.com", "them.us"],
            ["wired.co.uk"]
        ].map((hosts, i) => ["Conde Nast " + (i + 1), {
            urlPattern: onSites(...hosts),
            rules: ["bxid", "cndid", "esrc", "hash[abc]", "mbid"]
        }])),
        techcrunch: {
            urlPattern: onSites("techcrunch.com"),
            rules: ["tpcc"]
        },
        cnet: {
            urlPattern: onSites("cnet.com"),
            rules: ["intcid"]
        },
        "gamespot.com": {
            urlPattern: onSites("gamespot.com"),
            rules: ["intcid"]
        },
        "espn.com": {
            urlPattern: onSites("espn.com"),
            rules: ["appsrc"]
        },
        "time.com": {
            urlPattern: onSites("time.com"),
            rules: ["iid"]
        },
        "medium.com": {
            urlPattern: onSites("medium.com"),
            redirections: [wrapper("medium\\.com\\/r\\/?", "url")]
        },
        "substack.com": {
            urlPattern: onSites("substack.com"),
            rules: ["isFreemail"],
            referralMarketing: ["r"]
        },

        // Search, software and others
        google: {
            urlPattern: onSites("google.*"),
            rules: ["sclient", "g_ep", "visit_id", "uds"]
        },
        // The browser that the search came from. Other services of Google need the name.
        "google search": {
            urlPattern: "^https?:\\/\\/(?:www\\.)?google(?:\\.[a-z]{2,}){1,}\\/search\\?",
            rules: ["client"]
        },
        bing: {
            urlPattern: onSites("bing.*"),
            // "a1" and the address in base64. Pages of Bing itself have no "http" there and are left alone.
            redirectRules: [{
                id: "bing-click",
                match: {regex: "^https?:\\/\\/(?:www\\.)?bing\\.com\\/ck\\/a\\?(?:[^#]*&)?u=a1(aHR0c[a-z0-9_-]+)", caseSensitive: false},
                preprocessors: [{type: "base64UrlDecode", inputs: [1]}]
            }]
        },
        yandex: {
            urlPattern: onSites("yandex.*"),
            rules: ["suggest_reqid", "persistent_id", "source-serpid", "banerid", "stid", "msid", "mlid", "search_(?:source|domain)"]
        },
        baidu: {
            urlPattern: onSites("baidu.com"),
            rules: ["rsv_(?:pq|t)", "eqid"]
        },
        yahoo: {
            urlPattern: onSites("yahoo.com"),
            rules: ["ncid", "soc_(?:src|trk)", "\\.tsrc"]
        },
        naver: {
            urlPattern: onSites("naver.com"),
            rules: ["trackingCode", "proxyReferer", "referrerCode", "NaPm"]
        },
        msn: {
            urlPattern: onSites("msn.com"),
            rules: ["ocid", "cvid", "ei", "pc"]
        },
        microsoft: {
            urlPattern: onSites("microsoft.com", "office.com", "xbox.com"),
            rules: ["ocid", "nclid", "cvid"]
        },
        adobe: {
            urlPattern: onSites("adobe.com"),
            rules: ["trackingid"]
        },
        wikipedia: {
            urlPattern: onSites("wikipedia.org"),
            rules: ["wprov"]
        },
        "github.com": {
            urlPattern: onSites("github.com"),
            rules: ["notification_referrer_id", "reference_location", "ref_(?:cta|loc|page|plan|product|style|type)"]
        },
        "change.org": {
            urlPattern: onSites("change.org"),
            rules: ["recruiter", "recruited_by_id", "share_id"]
        },
        "gofundme.com": {
            urlPattern: onSites("gofundme.com"),
            rules: ["attribution_id"]
        },
        "zhihu.com": {
            urlPattern: onSites("zhihu.com"),
            rules: ["share_code", "hybrid_search_(?:extra|source)"],
            redirections: [wrapper("link\\.zhihu\\.com\\/", "target")]
        },

        // Pages that only lead to another site
        steamcommunity: {
            urlPattern: onSites("steamcommunity.com"),
            redirections: [wrapper("steamcommunity\\.com\\/linkfilter\\/", "u(?:rl)?")]
        },
        donanimhaber: {
            urlPattern: onSites("donanimhaber.com"),
            redirections: [wrapper("(?:forum\\.|www\\.)?donanimhaber\\.com\\/ExternalLinkRedirect", "url")]
        },
        "disq.us": {
            urlPattern: onSites("disq.us"),
            // The address, ":" and a check value.
            redirectRules: [{
                id: "disqus-link",
                match: {
                    regex: "^https?:\\/\\/disq\\.us\\/(?:url)?\\?(?:[^#]*&)?url=(https?(?::|%3A)[^&#]+?)(?:(?::|%3A)[a-z0-9_-]+)?(?:[&#]|$)",
                    caseSensitive: false
                },
                preprocessors: [{type: "urlDecode", inputs: [1]}]
            }]
        },
        "search.app": {
            urlPattern: onSites("search.app"),
            redirections: [wrapper("search\\.app\\/", "link")]
        },
        "AMP cache": {
            urlPattern: onSites("cdn.ampproject.org"),
            redirectRules: [{
                id: "amp-cache",
                match: {regex: "^https?:\\/\\/[a-z0-9-]+\\.cdn\\.ampproject\\.org\\/[cv]\\/s\\/([^#]+)", caseSensitive: false},
                replacePattern: "https://§1§"
            }]
        },
        "Chinese sites": {
            urlPattern: onSites("csdn.net", "douban.com", "juejin.cn", "jianshu.com", "gitee.com", "weibo.cn"),
            redirections: [
                wrapper("link\\.csdn\\.net\\/", "target"), wrapper("www\\.douban\\.com\\/link2\\/", "url"),
                wrapper("link\\.juejin\\.cn\\/", "target"), wrapper("links\\.jianshu\\.com\\/go", "to"),
                wrapper("www\\.jianshu\\.com\\/go-wild", "url"), wrapper("gitee\\.com\\/link", "target"),
                wrapper("weibo\\.cn\\/sinaurl", "u")
            ]
        },
        "Links in e-mails": {
            urlPattern: onSites("mailchimp.com", "squarespace-mail.com", "email.stripe.com", "click.redditmail.com"),
            redirections: [wrapper("mailchimp\\.com\\/mctx\\/clicks\\/?", "url"), wrapper("engage\\.squarespace-mail\\.com\\/r", "u")],
            redirectRules: [{
                id: "amazon-ses",
                match: {regex: "^https?:\\/\\/(?:email\\.stripe|click\\.redditmail)\\.com\\/CL0\\/(https?(?::|%3A)[^?#]+?)\\/[0-9]\\/[a-f0-9-]+\\/", caseSensitive: false},
                preprocessors: [{type: "urlDecode", inputs: [1]}]
            }]
        }
    }
};

const EXTENDABLE_KEYS = ["rules", "referralMarketing", "exceptions", "redirections", "redirectRules"];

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
        for (const key of EXTENDABLE_KEYS) {
            if (extra[key]) merged[name][key] = [...new Set([...(known[key] || []), ...extra[key]])];
        }
    }

    return merged;
}
