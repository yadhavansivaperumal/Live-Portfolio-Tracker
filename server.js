"use strict";

require("dotenv").config();

const express = require("express");
const path = require("path");

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: "10kb" }));
app.use(express.urlencoded({ extended: false }));
app.use(express.static(__dirname));

// =====================================
// KOTAK SESSION
// =====================================

let kotakViewSession = null;
let kotakSession = null;

let scripCache = {
    at: 0,
    items: []
};

let moversCache = {
    at: 0,
    data: null
};

const SCRIP_CACHE_MS = 12 * 60 * 60 * 1000;
const MOVERS_CACHE_MS = 60 * 1000;
const QUOTE_BATCH_SIZE = 40;

// =====================================
// HELPERS
// =====================================

function messageOf(value) {
    if (typeof value === "string") return value;
    if (value instanceof Error) return value.message;

    if (value && typeof value === "object") {
        return String(
            value.message ||
            value.errorMessage ||
            value.description ||
            value.error ||
            value.emsg ||
            JSON.stringify(value)
        );
    }

    return String(value || "Unknown API error.");
}

async function readResponse(response) {
    const raw = await response.text();

    let data;

    try {
        data = raw ? JSON.parse(raw) : {};
    } catch {
        throw new Error(
            `Kotak returned invalid response. HTTP ${response.status}`
        );
    }

    if (
        !response.ok ||
        data.success === false ||
        String(data.stat || "").toLowerCase() === "not_ok"
    ) {
        throw new Error(
            messageOf(data.message || data.error || data.emsg || data)
        );
    }

    return data;
}

function responseData(result) {
    return result?.data ?? result;
}

function ensureSession(res) {
    if (kotakSession) return true;

    res.status(401).json({
        success: false,
        connected: false,
        message: "Connect Kotak Neo first."
    });

    return false;
}

function accessHeaders() {
    return {
        Authorization: process.env.KOTAK_ACCESS_TOKEN,
        "Content-Type": "application/json"
    };
}

function portfolioHeaders() {
    return {
        accept: "application/json",
        Auth: kotakSession.token,
        Sid: kotakSession.sid,
        "neo-fin-key": "neotradeapi",
        "Content-Type": "application/x-www-form-urlencoded"
    };
}

// =====================================
// CSV PARSER
// =====================================

function parseCsv(text) {
    const rows = [];
    let row = [];
    let cell = "";
    let quoted = false;

    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        const next = text[i + 1];

        if (ch === '"' && quoted && next === '"') {
            cell += '"';
            i++;
        } else if (ch === '"') {
            quoted = !quoted;
        } else if (ch === "," && !quoted) {
            row.push(cell);
            cell = "";
        } else if (
            (ch === "\n" || ch === "\r") &&
            !quoted
        ) {
            if (ch === "\r" && next === "\n") i++;

            row.push(cell);

            if (row.some(v => v.trim())) {
                rows.push(row);
            }

            row = [];
            cell = "";
        } else {
            cell += ch;
        }
    }

    row.push(cell);

    if (row.some(v => v.trim())) {
        rows.push(row);
    }

    if (rows.length < 2) return [];

    const headers = rows[0].map(v =>
        v.replace(/^\uFEFF/, "").trim()
    );

    return rows.slice(1).map(values => {
        const item = {};

        headers.forEach((header, index) => {
            item[header] = String(values[index] ?? "").trim();
        });

        return item;
    });
}

function field(row, names) {
    for (const name of names) {
        if (row[name] !== undefined && row[name] !== "") {
            return row[name];
        }

        const key = Object.keys(row).find(
            k => k.toLowerCase() === name.toLowerCase()
        );

        if (key && row[key] !== "") {
            return row[key];
        }
    }

    return "";
}

// =====================================
// NSE SCRIP MASTER
// =====================================

async function getNseScrips() {
    if (
        scripCache.items.length &&
        Date.now() - scripCache.at < SCRIP_CACHE_MS
    ) {
        return scripCache.items;
    }

    const masterUrl =
        `${kotakSession.baseUrl}/script-details/1.0/masterscrip/file-paths`;

    const masterResponse = await fetch(masterUrl, {
        headers: accessHeaders()
    });

    const master = responseData(
        await readResponse(masterResponse)
    );

    const paths = master.filesPaths || [];

    if (!Array.isArray(paths) || !paths.length) {
        throw new Error("Kotak Scrip Master file paths not found.");
    }

    // Prefer latest NSE Cash v1 master.
    const csvUrl =
        paths.find(url => /nse_cm-v1\.csv/i.test(url)) ||
        paths.find(url => /nse_cm\.csv/i.test(url));

    if (!csvUrl) {
        throw new Error("NSE Cash Scrip Master CSV not found.");
    }

    const csvResponse = await fetch(csvUrl);

    if (!csvResponse.ok) {
        throw new Error("Unable to download NSE Scrip Master.");
    }

    const rows = parseCsv(await csvResponse.text());

    const instruments = [];
    const seen = new Set();

    for (const row of rows) {
        const exchange = field(row, ["pExchSeg"]);
        const pSymbol = field(row, ["pSymbol"]);
        const tradingSymbol = field(row, ["pTrdSymbol"]);
        const series = field(row, ["pSeries"]);

        if (
            exchange &&
            exchange.toLowerCase() !== "nse_cm"
        ) continue;

        if (!pSymbol || !tradingSymbol) continue;

        if (
            series &&
            !["eq", "be", "bz"].includes(series.toLowerCase())
        ) continue;

        const symbol = tradingSymbol
            .replace(/-(EQ|BE|BZ)$/i, "")
            .trim();

        if (!symbol || seen.has(symbol)) continue;

        if (!/^[A-Z0-9&._-]+$/i.test(symbol)) continue;

        seen.add(symbol);

        instruments.push({
            symbol,
            pSymbol,
            tradingSymbol,
            exchange: "nse_cm"
        });
    }

    if (!instruments.length) {
        throw new Error(
            "NSE Scrip Master loaded but no equity instruments were found."
        );
    }

    scripCache = {
        at: Date.now(),
        items: instruments
    };

    return instruments;
}

// =====================================
// QUOTE BATCHES
// =====================================

function makeBatches(items, size) {
    const batches = [];

    for (let i = 0; i < items.length; i += size) {
        batches.push(items.slice(i, i + size));
    }

    return batches;
}

async function getQuoteBatch(batch) {
    const query = batch
        .map(item => `${item.exchange}|${item.pSymbol}`)
        .join(",");

    const url =
        `${kotakSession.baseUrl}/script-details/1.0/quotes/neosymbol/` +
        `${encodeURIComponent(query)}/all`;

    const response = await fetch(url, {
        headers: accessHeaders()
    });

    const result = responseData(
        await readResponse(response)
    );

    if (Array.isArray(result)) return result;
    if (Array.isArray(result?.quotes)) return result.quotes;
    if (Array.isArray(result?.data)) return result.data;

    return [];
}

async function getAllNseQuotes(instruments) {
    const batches = makeBatches(
        instruments,
        QUOTE_BATCH_SIZE
    );

    const allQuotes = [];

    // Four requests at a time, with a short pause.
    for (let i = 0; i < batches.length; i += 4) {
        const group = batches.slice(i, i + 4);

        const results = await Promise.all(
            group.map(batch => getQuoteBatch(batch))
        );

        results.forEach(quotes => {
            allQuotes.push(...quotes);
        });

        if (i + 4 < batches.length) {
            await new Promise(resolve =>
                setTimeout(resolve, 500)
            );
        }
    }

    return allQuotes;
}

// =====================================
// TOP 15 GAINERS / LOSERS
// =====================================

async function getMarketMovers() {
    if (
        moversCache.data &&
        Date.now() - moversCache.at < MOVERS_CACHE_MS
    ) {
        return moversCache.data;
    }

    const instruments = await getNseScrips();

    const tokenMap = new Map();

    instruments.forEach(item => {
        tokenMap.set(
            String(item.pSymbol).toUpperCase(),
            item
        );
    });

    const quotes = await getAllNseQuotes(instruments);

    const unique = new Map();

    for (const quote of quotes) {
        const token = String(
            quote.exchange_token ??
            quote.pSymbol ??
            quote.token ??
            ""
        ).toUpperCase();

        const instrument = tokenMap.get(token);

        if (!instrument) continue;

        const price = Number(quote.ltp);
        const change = Number(quote.change);
        const percent = Number(quote.per_change);

        if (
            !Number.isFinite(price) ||
            price <= 0 ||
            !Number.isFinite(percent)
        ) continue;

        unique.set(instrument.symbol, {
            symbol: instrument.symbol,
            tradingSymbol: instrument.tradingSymbol,
            price,
            change: Number.isFinite(change) ? change : 0,
            percentChange: percent,
            volume: Number(quote.last_volume || 0)
        });
    }

    const allStocks = [...unique.values()];

    const gainers = allStocks
        .filter(stock => stock.percentChange > 0)
        .sort((a, b) =>
            b.percentChange - a.percentChange
        )
        .slice(0, 15);

    const losers = allStocks
        .filter(stock => stock.percentChange < 0)
        .sort((a, b) =>
            a.percentChange - b.percentChange
        )
        .slice(0, 15);

    const data = {
        instrumentsChecked: instruments.length,
        quotesReceived: allStocks.length,
        gainers,
        losers,
        updatedAt: new Date().toISOString()
    };

    moversCache = {
        at: Date.now(),
        data
    };

    return data;
}

// =====================================
// PAGES
// =====================================

app.get("/", (req, res) => {
    res.sendFile(path.join(__dirname, "index.html"));
});

app.get("/kotak-login", (req, res) => {
    res.sendFile(path.join(__dirname, "kotak-login.html"));
});

app.get("/kotak-login.html", (req, res) => {
    res.sendFile(path.join(__dirname, "kotak-login.html"));
});

// =====================================
// SERVER STATUS
// =====================================

app.get("/api/status", (req, res) => {
    res.json({
        success: true,
        server: "running",
        kotakConnected: Boolean(kotakSession),
        cryptoApiConfigured: Boolean(
            process.env.COINGECKO_API_KEY
        )
    });
});

app.get("/api/market/status", (req, res) => {
    res.json({
        success: true,
        provider: "Kotak Neo",
        connected: Boolean(kotakSession),
        connectedAt: kotakSession?.connectedAt || null
    });
});

// =====================================
// TOTP LOGIN
// =====================================

app.post("/api/kotak/login/totp", async (req, res) => {
    try {
        const totp = String(req.body?.totp || "").trim();

        if (!/^\d{6}$/.test(totp)) {
            return res.status(400).json({
                success: false,
                message: "Enter a valid 6-digit TOTP."
            });
        }

        const accessToken = process.env.KOTAK_ACCESS_TOKEN;
        const mobileNumber = process.env.KOTAK_MOBILE_NUMBER;
        const ucc = process.env.KOTAK_UCC;

        if (!accessToken || !mobileNumber || !ucc) {
            return res.status(500).json({
                success: false,
                message: "Kotak credentials missing in .env."
            });
        }

        const response = await fetch(
            "https://mis.kotaksecurities.com/login/1.0/tradeApiLogin",
            {
                method: "POST",
                headers: {
                    Authorization: accessToken,
                    "neo-fin-key": "neotradeapi",
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    mobileNumber,
                    ucc,
                    totp
                })
            }
        );

        const data = responseData(
            await readResponse(response)
        );

        if (!data.token || !data.sid) {
            throw new Error("TOTP verification failed.");
        }

        kotakViewSession = {
            token: data.token,
            sid: data.sid
        };

        kotakSession = null;

        scripCache = { at: 0, items: [] };
        moversCache = { at: 0, data: null };

        res.json({
            success: true,
            message: "TOTP verified. Enter MPIN."
        });

    } catch (error) {
        kotakViewSession = null;

        res.status(400).json({
            success: false,
            message: messageOf(error)
        });
    }
});

// =====================================
// MPIN VALIDATION
// =====================================

app.post("/api/kotak/login/validate", async (req, res) => {
    try {
        const mpin = String(req.body?.mpin || "").trim();

        if (!/^\d{6}$/.test(mpin)) {
            return res.status(400).json({
                success: false,
                message: "Enter a valid 6-digit MPIN."
            });
        }

        if (!kotakViewSession) {
            return res.status(401).json({
                success: false,
                message: "Complete TOTP login first."
            });
        }

        const response = await fetch(
            "https://mis.kotaksecurities.com/login/1.0/tradeApiValidate",
            {
                method: "POST",
                headers: {
                    Authorization: process.env.KOTAK_ACCESS_TOKEN,
                    "neo-fin-key": "neotradeapi",
                    sid: kotakViewSession.sid,
                    Auth: kotakViewSession.token,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({ mpin })
            }
        );

        const data = responseData(
            await readResponse(response)
        );

        if (!data.token || !data.sid || !data.baseUrl) {
            throw new Error("MPIN validation failed.");
        }

        kotakSession = {
            token: data.token,
            sid: data.sid,
            baseUrl: String(data.baseUrl).replace(/\/+$/, ""),
            feedUrl: data.feedUrl || null,
            connectedAt: new Date().toISOString()
        };

        kotakViewSession = null;

        scripCache = { at: 0, items: [] };
        moversCache = { at: 0, data: null };

        res.json({
            success: true,
            connected: true,
            message: "Kotak Neo connected successfully."
        });

    } catch (error) {
        kotakViewSession = null;
        kotakSession = null;

        res.status(400).json({
            success: false,
            message: messageOf(error)
        });
    }
});

// =====================================
// LOGOUT
// =====================================

app.post("/api/kotak/logout", (req, res) => {
    kotakViewSession = null;
    kotakSession = null;

    scripCache = { at: 0, items: [] };
    moversCache = { at: 0, data: null };

    res.json({
        success: true,
        message: "Kotak session cleared."
    });
});

// =====================================
// NIFTY + BANK NIFTY + SENSEX
// =====================================

app.get("/api/market/quotes", async (req, res) => {
    try {
        if (!ensureSession(res)) return;

        const instruments = [
            "nse_cm|Nifty 50",
            "nse_cm|Nifty Bank",
            "bse_cm|SENSEX"
        ];

        const query = encodeURIComponent(
            instruments.join(",")
        );

        const url =
            `${kotakSession.baseUrl}/script-details/1.0/quotes/neosymbol/${query}/all`;

        const response = await fetch(url, {
            headers: accessHeaders()
        });

        const result = await readResponse(response);

        res.json({
            success: true,
            provider: "Kotak Neo",
            connected: true,
            data: responseData(result)
        });

    } catch (error) {
        res.status(502).json({
            success: false,
            message: messageOf(error)
        });
    }
});

// =====================================
// TOP 15 MARKET MOVERS
// =====================================

app.get("/api/market/movers", async (req, res) => {
    try {
        if (!ensureSession(res)) return;

        const data = await getMarketMovers();

        res.json({
            success: true,
            provider: "Kotak Neo",
            connected: true,
            ...data
        });

    } catch (error) {
        console.error("Market movers error:", messageOf(error));

        res.status(502).json({
            success: false,
            message: messageOf(error),
            hint: "Check NSE Scrip Master and Kotak quote API access."
        });
    }
});

// =====================================
// PERSONAL KOTAK HOLDINGS
// =====================================

app.get("/api/portfolio/holdings", async (req, res) => {
    try {
        if (!ensureSession(res)) return;

        const url =
            `${kotakSession.baseUrl}/portfolio/v1/holdings`;

        const response = await fetch(url, {
            method: "GET",
            headers: portfolioHeaders()
        });

        const result = responseData(
            await readResponse(response)
        );

        const rows = Array.isArray(result)
            ? result
            : Array.isArray(result?.holdings)
                ? result.holdings
                : Array.isArray(result?.data)
                    ? result.data
                    : [];

        const holdings = rows.map(item => {
            const quantity = Number(item.quantity || 0);
            const averagePrice = Number(item.averagePrice || 0);
            const marketValue = Number(item.mktValue || 0);

            const holdingCost = Number(
                item.holdingCost ||
                quantity * averagePrice
            );

            const profitLoss = Number(
                item.unrealisedGainLoss ??
                (marketValue - holdingCost)
            );

            return {
                symbol:
                    item.displaySymbol ||
                    item.symbol ||
                    item.commonScripCode ||
                    "--",

                name:
                    item.instrumentName ||
                    item.displaySymbol ||
                    item.symbol ||
                    "Holding",

                exchange: item.exchangeSegment || "",
                quantity,
                sellableQuantity: Number(item.sellableQuantity || 0),
                averagePrice,

                currentPrice:
                    quantity > 0 && marketValue > 0
                        ? marketValue / quantity
                        : Number(item.closingPrice || 0),

                marketValue,
                holdingCost,
                profitLoss,

                profitLossPercent:
                    holdingCost > 0
                        ? (profitLoss / holdingCost) * 100
                        : 0
            };
        });

        const totals = holdings.reduce((acc, item) => {
            acc.investment += item.holdingCost;
            acc.marketValue += item.marketValue;
            acc.profitLoss += item.profitLoss;
            acc.quantity += item.quantity;

            return acc;
        }, {
            investment: 0,
            marketValue: 0,
            profitLoss: 0,
            quantity: 0
        });

        res.json({
            success: true,
            provider: "Kotak Neo",
            connected: true,
            count: holdings.length,
            totals,
            holdings,
            updatedAt: new Date().toISOString()
        });

    } catch (error) {
        console.error("Holdings error:", messageOf(error));

        res.status(502).json({
            success: false,
            message: messageOf(error)
        });
    }
});

// =====================================
// CRYPTO STATUS
// =====================================

app.get("/api/crypto/status", (req, res) => {
    res.json({
        success: true,
        provider: "CoinGecko",
        connected: Boolean(process.env.COINGECKO_API_KEY)
    });
});

// =====================================
// 404
// =====================================

app.use((req, res) => {
    res.status(404).json({
        success: false,
        message: "Requested route not found."
    });
});

// =====================================
// ERROR HANDLER
// =====================================

app.use((error, req, res, next) => {
    console.error("Server error:", messageOf(error));

    res.status(500).json({
        success: false,
        message: messageOf(error)
    });
});

// =====================================
// START SERVER
// =====================================

app.listen(PORT, "127.0.0.1", () => {
    console.log("----------------------------------");
    console.log("BudgetPlanner Pro Server Running");
    console.log(`http://127.0.0.1:${PORT}`);
    console.log("----------------------------------");
});