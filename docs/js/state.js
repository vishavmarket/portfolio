// What the page currently knows. Everything here lives only in memory.
import { TIERS } from "./calc.js";

const remembered = (key, fallback) => { try { return localStorage.getItem(key) || fallback; } catch { return fallback; } };

export const state = {
  password: "", ledger: null, sha: null, prices: {}, classes: {}, history: {}, strength: {},
  tab: "Stocks", pick: "", stockSearch: "", fundSearch: "", sipSearch: "", soldSearch: "", dividendSearch: "", journalSearch: "", journalYear: "", reportYear: "", reportMonth: "", lastTab: {}, headerStyle: remembered("portfolio-header", "summary"), ledgerPlatform: "*", sipPlatform: "*", open: new Set(), broker: "*", soldBroker: "*", fundPlatform: "*", fyBroker: "*", chartRange: "all", curve: {}, year: "", brokerYear: "", tier: "sector", period: "today",
  unsaved: false, busy: false,
};

export const quotes = () => ({ ...state.ledger.seedQuotes, ...state.prices.quotes });
export const navs = () => state.prices.navs || {};
export const historyDays = () => state.history.days || {};

const blank = Object.fromEntries(TIERS.map(([key]) => [key, "Unclassified"]));

// Your own correction wins over what the robot found.
export function classOf(symbol) {
  const mine = state.ledger.classOverrides?.[symbol];
  const found = state.classes.stocks?.[symbol?.toUpperCase()];
  return { ...blank, ...(found || {}), ...(mine || {}) };
}

export const companyName = (symbol) => state.classes.stocks?.[symbol]?.name || symbol;
