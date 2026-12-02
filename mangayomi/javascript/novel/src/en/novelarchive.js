const mangayomiSources = [{
    "name": "NovelArchive",
    "lang": "en",
    "baseUrl": "https://novelarchive.st",
    "apiUrl": "",
    "iconUrl": "https://raw.githubusercontent.com/heyjohnnyinc/dartosu-altstore/main/mangayomi/icon/novelarchive.png",
    "typeSource": "single",
    "itemType": 2,
    "isNsfw": false,
    "hasCloudflare": true,
    "version": "1.0.1",
    "dateFormat": "",
    "dateFormatLocale": "",
    "pkgPath": "novel/src/en/novelarchive.js",
    "notes": "If you see a Cloudflare error: open this source in WebView, tick the box, go back and retry."
}];

// NovelArchive (novelarchive.st) for Mangayomi.
//
// The site is a JavaScript app over a JSON API (/api/novels...). The whole
// domain, API included, sits behind a Cloudflare "verify you are human"
// check. Mangayomi handles that itself: it detects the challenge, tries to
// clear it in a hidden WebView, and otherwise asks you to tick the box once in
// WebView. It then stores the cf_clearance cookie and the WebView's
// User-Agent and sends both with every request.
//
// cf_clearance is only accepted together with the User-Agent that earned it,
// so this extension must NEVER set its own User-Agent header.

const NA_PER_PAGE = 20;
const NA_DEFAULT_BASE = "https://novelarchive.st";

const NA_GENRES = [
    "Action", "Adult", "Adventure", "Comedy", "Drama", "Eastern", "Ecchi",
    "Fan-Fiction", "Fantasy", "Game", "Gender Bender", "Harem", "Historical",
    "Horror", "Isekai", "Josei", "LGBT+", "LitRPG", "Magic", "Magical Realism",
    "Manhua", "Martial Arts", "Mature", "Mecha", "Military", "Modern Life",
    "Mystery", "Other", "Psychological", "Reincarnation", "Romance",
    "School Life", "Sci-Fi", "Seinen", "Shoujo", "Shoujo Ai", "Shounen",
    "Shounen Ai", "Slice Of Life", "Smut", "Sports", "Supernatural", "System",
    "Thriller", "Tragedy", "Urban", "Urban Life", "Video Games", "War", "Wuxia",
    "Xianxia", "Xuanhuan", "Yaoi", "Yuri"
];

class DefaultExtension extends MProvider {
    constructor() {
        super();
        this.client = new Client();
        this.searchSeen = {};
        this.searchKey = "";
        this.useWebView = false;
    }

    // ---------- settings ----------

    getPreference(key) {
        try {
            return new SharedPreferences().get(key);
        } catch (e) {
            return null;
        }
    }

    getBaseUrl() {
        let url = this.getPreference("na_base_url");
        url = typeof url === "string" ? url.trim() : "";
        if (!/^https?:\/\/[^\/\s]+/i.test(url)) url = NA_DEFAULT_BASE;
        return url.replace(/\/+$/, "");
    }

    // Images and pages: Referer only. No User-Agent (see top of file).
    getHeaders(url) {
        return { "Referer": this.getBaseUrl() + "/" };
    }

    get supportsLatest() {
        return true;
    }

    // ---------- networking ----------

    isCloudflare(res) {
        const headers = res && res.headers ? res.headers : {};
        for (const k in headers) {
            if (String(k).toLowerCase() === "cf-mitigated" &&
                String(headers[k]).toLowerCase().indexOf("challenge") !== -1) {
                return true;
            }
        }
        const body = String((res && res.body) || "").slice(0, 3000);
        return (res.statusCode === 403 || res.statusCode === 503 || res.statusCode === 429) &&
            /Just a moment|cf-browser-verification|challenge-platform|Performing security verification|cf_chl_/i.test(body);
    }

    // A request the site's protection refused: Cloudflare challenge or block,
    // a bare 403/503, or a web page where JSON was expected.
    isBlocked(res) {
        if (!res) return true;
        if (this.isCloudflare(res)) return true;
        if (res.statusCode === 401 || res.statusCode === 403 || res.statusCode === 503) return true;
        if (res.statusCode >= 200 && res.statusCode < 300 &&
            /^\s*(<!doctype|<html)/i.test(String(res.body || "").slice(0, 200))) return true;
        return false;
    }

    // Direct request through the app's HTTP client.
    async directGet(url) {
        return await this.client.get(url, {
            "Accept": "application/json, text/plain, */*",
            "Referer": this.getBaseUrl() + "/"
        });
    }

    // The same request made from inside a hidden WebView: a real browser with
    // the same cookies as the WebView you open from the app. Used when the
    // site refuses the app's own client (it answers it with a 403).
    async webViewGet(url) {
        if (typeof evaluateJavascriptViaWebview !== "function") return null;
        const script =
            "(function(){" +
            // On a challenge page, do nothing: it reloads itself once passed
            // and the script runs again on the real page.
            "var t=(document.title||'')+' '+((document.body&&document.body.innerText)||'').slice(0,400);" +
            "if(/Just a moment|Performing security verification|Verify you are human|Checking your browser/i.test(t)){return;}" +
            "if(window.__naStarted){return;}window.__naStarted=true;" +
            "function send(s,b){try{window.flutter_inappwebview.callHandler('setResponse',JSON.stringify({s:s,b:b}));}catch(e){}}" +
            "fetch(" + JSON.stringify(url) + ",{credentials:'include',headers:{'Accept':'application/json, text/plain, */*'}})" +
            ".then(function(r){return r.text().then(function(t){send(r.status,t);});})" +
            ".catch(function(e){send(0,String(e));});" +
            "})();";
        let raw = "";
        try {
            raw = await evaluateJavascriptViaWebview(
                this.getBaseUrl() + "/robots.txt",
                { "Referer": this.getBaseUrl() + "/" },
                [script],
                25
            );
        } catch (e) {
            return null;
        }
        if (!raw) return null;
        try {
            const r = JSON.parse(raw);
            return { statusCode: r.s, body: r.b, headers: {} };
        } catch (e) {
            return null;
        }
    }

    async api(path) {
        const url = this.getBaseUrl() + path;
        let res = null;
        let via = "app";

        if (!this.useWebView) {
            res = await this.directGet(url);
            if (this.isBlocked(res)) {
                const wv = await this.webViewGet(url);
                if (wv && !this.isBlocked(wv)) {
                    this.useWebView = true; // skip the doomed direct try from now on
                    res = wv;
                    via = "webview";
                }
            }
        } else {
            res = await this.webViewGet(url);
            via = "webview";
            if (!res || this.isBlocked(res)) {
                const direct = await this.directGet(url);
                if (!this.isBlocked(direct)) {
                    this.useWebView = false;
                    res = direct;
                    via = "app";
                } else if (!res) {
                    res = direct;
                    via = "app";
                }
            }
        }

        if (this.isBlocked(res)) {
            const snippet = String((res && res.body) || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
            throw new Error("NovelArchive blocked the request (HTTP " + (res ? res.statusCode : "?") + ", " + via + "). " +
                "Open NovelArchive in WebView, tick \"Verify you are human\" if it asks, wait for the site to load, go back and retry." +
                (snippet ? " Site said: " + snippet : ""));
        }
        if (res.statusCode === 429) {
            throw new Error("NovelArchive is rate limiting requests. Wait a few seconds and retry.");
        }
        if (res.statusCode === 404) {
            const err = new Error("NovelArchive: not found (404) " + path);
            err.notFound = true;
            throw err;
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
            throw new Error("NovelArchive answered HTTP " + res.statusCode + " for " + path + " (" + via + ")");
        }

        try {
            return JSON.parse(res.body);
        } catch (e) {
            throw new Error("NovelArchive returned data that could not be read (" + via + ").");
        }
    }

    // ---------- helpers ----------

    clean(value) {
        return value === undefined || value === null ? "" : String(value).trim();
    }

    absoluteUrl(value) {
        const url = this.clean(value);
        if (!url) return "";
        if (/^https?:\/\//i.test(url)) return url;
        if (url.indexOf("//") === 0) return "https:" + url;
        return this.getBaseUrl() + (url.charAt(0) === "/" ? "" : "/") + url;
    }

    novelLink(id) {
        return this.getBaseUrl() + "/novel?id=" + encodeURIComponent(id);
    }

    // Accepts a full link from any NovelArchive domain, "?id=...", or a bare id.
    idFromLink(link) {
        const value = this.clean(link);
        const m = value.match(/[?&](?:id|novel)=([^&#]+)/);
        if (m) return decodeURIComponent(m[1]);
        return decodeURIComponent(value.replace(/^https?:\/\/[^\/]+/i, "").replace(/^\/+/, "").split(/[?#]/)[0]);
    }

    toItem(n) {
        return {
            name: this.clean(n.title) || "Untitled",
            imageUrl: this.absoluteUrl(n.cover_url || n.novel_image || n.image_url),
            link: this.novelLink(String(n.id))
        };
    }

    toItems(novels) {
        const out = [];
        const seen = {};
        const list = Array.isArray(novels) ? novels : [];
        for (let i = 0; i < list.length; i++) {
            const n = list[i];
            if (!n || n.id === undefined || n.id === null || !n.title) continue;
            const id = String(n.id);
            if (seen[id]) continue;
            seen[id] = true;
            out.push(this.toItem(n));
        }
        return out;
    }

    novelsFrom(data) {
        if (Array.isArray(data)) return data;
        if (data && Array.isArray(data.novels)) return data.novels;
        if (data && Array.isArray(data.results)) return data.results;
        if (data && Array.isArray(data.data)) return data.data;
        return [];
    }

    qs(params) {
        const parts = [];
        for (const k in params) {
            const v = params[k];
            if (v === undefined || v === null || v === "") continue;
            parts.push(encodeURIComponent(k) + "=" + encodeURIComponent(String(v)));
        }
        return parts.join("&");
    }

    positiveInt(value) {
        const n = parseInt(String(value === undefined || value === null ? "" : value).replace(/[^\d]/g, ""), 10);
        return isFinite(n) && n > 0 ? n : 0;
    }

    statusOf(novel) {
        const s = (this.clean(novel.release_status) + " " + this.clean(novel.ongoing) + " " + this.clean(novel.status)).toLowerCase();
        if (s.indexOf("complete") !== -1) return 1;
        if (s.indexOf("hiatus") !== -1) return 2;
        if (s.indexOf("cancel") !== -1 || s.indexOf("dropped") !== -1) return 3;
        if (s.indexOf("ongoing") !== -1 || s.indexOf("true") !== -1) return 0;
        return 5;
    }

    genresOf(value) {
        const raw = Array.isArray(value) ? value : String(value || "").split(",");
        const out = [];
        const seen = {};
        for (let i = 0; i < raw.length; i++) {
            const g = this.clean(typeof raw[i] === "object" && raw[i] ? raw[i].name : raw[i]);
            if (g && !seen[g.toLowerCase()]) {
                seen[g.toLowerCase()] = true;
                out.push(g);
            }
        }
        return out;
    }

    escapeHtml(s) {
        return String(s)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;");
    }

    // The API sends plain text. Blank lines separate paragraphs; if there are
    // none, every line is its own paragraph.
    textToHtml(text) {
        const t = String(text || "").replace(/\r\n?/g, "\n").trim();
        if (!t) return "";
        if (/<\s*(p|br|div)\b/i.test(t)) return t;
        const blocks = /\n\s*\n/.test(t) ? t.split(/\n\s*\n+/) : t.split("\n");
        const out = [];
        for (let i = 0; i < blocks.length; i++) {
            const para = blocks[i].replace(/\s*\n\s*/g, " ").trim();
            if (para) out.push("<p>" + this.escapeHtml(para) + "</p>");
        }
        return out.join("");
    }

    // ---------- browse ----------

    async getPopular(page) {
        const data = await this.api("/api/novels?" + this.qs({
            sort: "popular",
            page: Math.max(1, page),
            per_page: NA_PER_PAGE
        }));
        const novels = this.novelsFrom(data);
        return { list: this.toItems(novels), hasNextPage: novels.length >= NA_PER_PAGE };
    }

    async getLatestUpdates(page) {
        const data = await this.api("/api/novels/recently-updated?" + this.qs({
            limit: NA_PER_PAGE,
            offset: (Math.max(1, page) - 1) * NA_PER_PAGE
        }));
        const novels = this.novelsFrom(data);
        return { list: this.toItems(novels), hasNextPage: novels.length >= NA_PER_PAGE };
    }

    async search(query, page, filters) {
        const f = this.readFilters(filters);
        const q = this.clean(query);
        const params = {
            page: Math.max(1, page),
            per_page: NA_PER_PAGE,
            sort: f.sort,
            status: f.status,
            genres_include: f.include.join(","),
            genres_exclude: f.exclude.join(","),
            genre_match: f.match
        };

        if (q) {
            // The search index ranks "rezero" well and "re:zero" badly.
            params.search = q.indexOf(" ") !== -1 ? q : (q.replace(/[^\p{L}\p{N}]+/gu, "") || q);
            params.fuzzy = "1";
            if (!f.sortTouched) delete params.sort;
        }

        const data = await this.api("/api/novels?" + this.qs(params));
        const novels = this.novelsFrom(data);
        let items = this.toItems(novels);

        // The search API never returns an empty page: page 2+ keeps repeating
        // the same tail. Drop anything already shown and stop when a page adds
        // nothing new.
        const key = JSON.stringify(params, ["search", "sort", "status", "genres_include", "genres_exclude", "genre_match"]);
        if (page <= 1 || key !== this.searchKey) {
            this.searchKey = key;
            this.searchSeen = {};
        }
        const fresh = [];
        for (let i = 0; i < items.length; i++) {
            if (!this.searchSeen[items[i].link]) {
                this.searchSeen[items[i].link] = true;
                fresh.push(items[i]);
            }
        }
        items = fresh;

        return { list: items, hasNextPage: items.length > 0 && novels.length >= NA_PER_PAGE };
    }

    // ---------- details and chapters ----------

    async getDetail(url) {
        const id = this.idFromLink(url);
        if (!id) throw new Error("NovelArchive: could not read the novel id from " + url);

        const data = await this.api("/api/novels/" + encodeURIComponent(id));
        const novel = data && data.novel ? data.novel : data;
        if (!novel || (!novel.title && !novel.chapter_names)) {
            throw new Error("NovelArchive: novel not found (" + id + ")");
        }

        const names = Array.isArray(novel.chapter_names) ? novel.chapter_names : [];
        const total = names.length || this.positiveInt(novel.total_chapters);
        const chapters = [];
        const used = {};
        for (let i = 0; i < total; i++) {
            const rawName = this.clean(names[i]);
            // The API numbers chapters by the "Chapter N" in their name; fall
            // back to the position when a name carries no number.
            // (Vol 3 of a series starts at "Chapter 8", and the API wants 8.)
            const m = rawName.match(/chapter\s*(\d+)/i);
            let num = m ? parseInt(m[1], 10) : 0;
            if (!(num > 0)) num = i + 1;
            // Two rows asking for the same number still need distinct links,
            // or the app merges their read state. "#n" is ignored when fetching.
            let link = encodeURIComponent(id) + "/" + num;
            if (used[link]) link += "#" + i;
            used[link] = true;
            chapters.push({
                name: rawName || ("Chapter " + num),
                url: link
            });
        }
        chapters.reverse(); // newest first, as Mangayomi expects

        const author = this.clean(novel.author);
        return {
            name: this.clean(novel.title) || "Untitled",
            link: this.novelLink(id),
            imageUrl: this.absoluteUrl(novel.cover_url || novel.novel_image || novel.image_url),
            description: this.clean(novel.description),
            author: author,
            artist: author,
            status: this.statusOf(novel),
            genre: this.genresOf(novel.genres),
            chapters: chapters
        };
    }

    async getHtmlContent(name, url) {
        const value = this.clean(url).replace(/#.*$/, "");
        let id = "";
        let num = "";
        const q = value.match(/[?&]novel=([^&#]+).*?[?&]chapter=(\d+)/);
        if (q) {
            id = decodeURIComponent(q[1]);
            num = q[2];
        } else {
            const slash = value.lastIndexOf("/");
            id = decodeURIComponent(value.slice(0, slash).replace(/^https?:\/\/[^\/]+/i, "").replace(/^\/+/, ""));
            num = value.slice(slash + 1);
        }
        if (!id || !/^\d+$/.test(num)) throw new Error("NovelArchive: bad chapter link " + url);

        const data = await this.api("/api/novels/" + encodeURIComponent(id) + "/chapters/" + num);
        const chapter = data && data.chapter ? data.chapter : data;
        const html = this.textToHtml(chapter && chapter.content);
        if (!html) throw new Error("NovelArchive: this chapter is empty on the site.");
        const title = this.clean(chapter && chapter.name);
        return (title ? "<h2>" + this.escapeHtml(title) + "</h2>" : "") + html;
    }

    async cleanHtmlContent(html) {
        return html;
    }

    // ---------- filters ----------

    getFilterList() {
        const opt = (name, value) => ({ type_name: "SelectOption", name: name, value: value });
        return [
            {
                type_name: "SelectFilter", type: "sort", name: "Sort by", state: 0,
                values: [opt("Popular", "popular"), opt("Recent", "recent"), opt("Top rated", "rating"), opt("Most chapters", "chapters")]
            },
            {
                type_name: "SelectFilter", type: "status", name: "Status", state: 0,
                values: [opt("All", ""), opt("Ongoing", "ongoing"), opt("Completed", "completed"), opt("Hiatus", "hiatus")]
            },
            {
                type_name: "SelectFilter", type: "genre_match", name: "Genre match", state: 0,
                values: [opt("All selected", ""), opt("Any selected", "any")]
            },
            {
                type_name: "GroupFilter", type: "genres", name: "Genres (tap twice to exclude)",
                state: NA_GENRES.map(g => ({ type_name: "TriState", name: g, value: g.toLowerCase(), state: 0 }))
            }
        ];
    }

    readFilters(filters) {
        const out = { sort: "popular", sortTouched: false, status: "", match: "", include: [], exclude: [] };
        let list = filters;
        if (typeof list === "string") {
            try { list = JSON.parse(list); } catch (e) { list = []; }
        }
        if (!Array.isArray(list)) return out;
        for (let i = 0; i < list.length; i++) {
            const f = list[i];
            if (!f || typeof f !== "object") continue;
            if (f.type_name === "SelectFilter" && Array.isArray(f.values)) {
                const idx = parseInt(f.state, 10) || 0;
                const picked = f.values[idx] ? String(f.values[idx].value) : "";
                if (f.type === "sort") {
                    out.sort = picked || "popular";
                    out.sortTouched = idx !== 0;
                } else if (f.type === "status") {
                    out.status = picked;
                } else if (f.type === "genre_match") {
                    out.match = picked;
                }
            } else if (f.type_name === "GroupFilter" && f.type === "genres" && Array.isArray(f.state)) {
                for (let j = 0; j < f.state.length; j++) {
                    const g = f.state[j];
                    if (!g) continue;
                    if (g.state === 1) out.include.push(g.value);
                    else if (g.state === 2) out.exclude.push(g.value);
                }
            }
        }
        return out;
    }

    // ---------- settings ----------

    getSourcePreferences() {
        return [{
            key: "na_base_url",
            editTextPreference: {
                title: "Site address",
                summary: "Change this if NovelArchive moves to a new domain. Default: " + NA_DEFAULT_BASE,
                value: NA_DEFAULT_BASE,
                dialogTitle: "Site address",
                dialogMessage: "Full address, for example https://novelarchive.st",
                text: NA_DEFAULT_BASE
            }
        }];
    }
}
