// Markeer de reizen van een maand in Mijn NS Zakelijk als WoonWerk, Zakelijk of Prive.
//
// Elke klik op de NS-site laadt de hele pagina opnieuw. Daarom staat de voortgang
// in sessionStorage (per tabblad) en doet elke geladen pagina precies één stap.
// Er wordt nooit verder geklikt voordat de nieuwe pagina er is.
(() => {
  "use strict";

  const TRAVEL_URL = "https://www.ns.nl/mijnnszakelijk/wicket/bookmarkable/" +
    "nl.ns.cupz.web.component.menu.HybrisTravelHistoryShortCutPage";
  const STATE = "ns-zakelijk-state-6";
  const WORKDAYS = "ns-zakelijk-workdays";
  const CHOICE = "ns-zakelijk-choice";
  const MONTH = "ns-zakelijk-month";
  const MINIMISED = "ns-zakelijk-minimised";
  const POSITION = "ns-zakelijk-position";
  // Een onderbroken run mag later niet vanzelf verder klikken.
  const MAX_AGE = 2 * 60 * 1000;
  const RELOAD_TIMEOUT = 30 * 1000;
  // NS toont een nieuwe markering niet altijd meteen. Zo vaak en zo lang wachten we.
  const RETRIES = 5;
  const RETRY_DELAY = 3 * 1000;

  // Een reis zonder keuze heeft een link voor elk van de drie keuzes.
  const TODO = 'a[title="Markeer als Zakenreis"]';
  // "Markeer Alles" geldt voor de reizen die in beeld staan (één pagina).
  // De sleutel is de tekst op de NS-site, de waarde het einde van de link.
  const CHOICES = { WoonWerk: "allCommuting", Zakelijk: "allBusiness", Prive: "allPrivate" };
  const DEFAULT_CHOICE = "WoonWerk";
  const markAllLink = (choice) => $(`a[href$="showHideAllBusinessPrivate-${CHOICES[choice]}"]`);
  const DAY_FIELD = 'input[name="afterDateTime:dayField"]';
  // Vanaf het begin, zodat bijv. "Correctietarieven Bus, Tram en Metro" niet meetelt.
  const TRAIN = /^Treinreizen/;
  const BTM = /^Bus, Tram en Metro/;
  const CORRECTION = /^Correctietarieven/;
  // De volgorde van het filter Reistype op de NS-site.
  const TYPES = ["Prive", "Zakelijk", "WoonWerk", "Onbekend"];
  const category = (product) => TRAIN.test(product) ? "train" : BTM.test(product) ? "btm"
    : CORRECTION.test(product) ? "correction" : "other";
  const REISTYPE = 'select[name="customerType"]';
  const ALLE = "";
  const ONBEKEND = "UNKNOWN"; // nog niet Zakelijk, Prive of WoonWerk
  // Elke fase leest of markeert met haar eigen filter "Reistype".
  const FILTER = { count: ALLE, scan: ONBEKEND, mark: ONBEKEND, verify: ALLE };

  // --- datums ---

  const pad = (n) => String(n).padStart(2, "0");
  const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const nlDay = (d) => `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`;
  const today = () => new Date(new Date().setHours(0, 0, 0, 0));

  function previousMonth() {
    const d = today();
    d.setDate(0);
    return isoDay(d).slice(0, 7);
  }

  function monthRange(month) {
    const [y, m] = month.split("-").map(Number);
    const first = new Date(y, m - 1, 1);
    const end = new Date(y, m, 0);
    // Op de laatste dag zelf is de maand ook nog niet voorbij.
    return { first, last: end < today() ? end : today(), incomplete: end >= today() };
  }

  function daySummary(travelled, month, workdays) {
    const { first, last } = monthRange(month);
    const weekdays = [];
    for (const d = new Date(first); d <= last; d.setDate(d.getDate() + 1)) {
      if (d.getDay() % 6) weekdays.push(nlDay(d));
    }
    // Welke dagen je vrij bent is niet bekend, dus reken naar rato (halven naar boven).
    const expected = Math.floor((weekdays.length * workdays * 2 + 5) / 10);
    const travelDays = weekdays.filter((d) => travelled.includes(d)).length;
    const weekend = travelled.filter((day) => {
      const [d, m, y] = day.split("-").map(Number);
      return new Date(y, m - 1, d).getDay() % 6 === 0;
    }).sort();
    return { expected, travelDays,
      homeDays: Math.max(expected - travelDays, 0), weekend };
  }

  // --- de pagina lezen ---

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const texts = (row, selector) =>
    $$(selector, row).map((e) => e.textContent.replace(/\s+/g, " ").trim());

  const journeys = () => $$("tr.journey");
  const dateOf = (row) => texts(row, ".date").join(" ");
  const isMarked = (row, choice) => texts(row, ".facet-on").includes(choice);
  // Datum en reis inclusief tijden, om te vergelijken met de bevestigde lijst.
  const tripKey = (row) => texts(row, ".date, .product-type, .location").join(" | ");

  // Een reis in losse onderdelen, om netjes te tonen.
  function describe(row) {
    const locations = texts(row, ".location");
    const times = locations.map((t) => /^\d{1,2}:\d{2}/.exec(t)?.[0]).filter(Boolean);
    const places = locations.map((t) => t.replace(/^(Check-in en -uit:|\d{1,2}:\d{2})\s*/, ""));
    return { date: dateOf(row), product: texts(row, ".product-type").join(" "),
      route: places.join(" → "), times: times.join(" – ") };
  }

  const activePage = () => Number($(".pages .active")?.textContent.trim() || 1);

  function forwardLink() {
    const link = $(".pages a.forward");
    return link && getComputedStyle(link).visibility !== "hidden" ? link : null;
  }

  // --- voortgang ---

  const load = () => JSON.parse(sessionStorage.getItem(STATE) || "null");
  const save = (state) =>
    sessionStorage.setItem(STATE, JSON.stringify({ ...state, time: Date.now() }));
  const clear = () => sessionStorage.removeItem(STATE);

  function check(condition, message) {
    if (!condition) throw new Error(message);
  }

  // Bewaar waar we zijn en klik. De volgende stap gebeurt op de nieuwe pagina.
  function clickAndWait(state, expect, element) {
    check(element, "Knop of link niet gevonden. Is de NS-site veranderd?");
    save({ ...state, expect });
    show(state);
    setTimeout(() => {
      clear();
      showError("De pagina is niet opnieuw geladen. Gestopt.");
    }, RELOAD_TIMEOUT);
    element.click();
  }

  // --- de stappen ---

  function submitFilter(state) {
    check($(DAY_FIELD), "Het datumfilter is er niet. Open je reizen en ben je ingelogd?");
    const { first, last } = monthRange(state.month);
    for (const [prefix, date] of [["afterDateTime", first], ["untilDateTime", last]]) {
      const values = [pad(date.getDate()), pad(date.getMonth() + 1), date.getFullYear()];
      ["day", "month", "year"].forEach((field, i) => {
        $(`input[name="${prefix}:${field}Field"]`).value = values[i];
      });
    }
    check($(REISTYPE), "Het filter Reistype is er niet. Is de NS-site veranderd?");
    $(REISTYPE).value = FILTER[state.phase];
    const button = $$('input[type="submit"]')
      .find((e) => e.value === "Bekijk reizen en transacties");
    clickAndWait({ ...state, page: 1, found: [] }, "page", button);
  }

  function startPass(state, phase) {
    submitFilter({ ...state, phase });
  }

  // Lees na een pauze opnieuw. Er wordt in die tijd niets gemarkeerd.
  function retry(state) {
    const next = { ...state, retries: (state.retries || 0) + 1 };
    save(next);
    show(next);
    setTimeout(() => {
      if (load()) run(() => submitFilter(next)); // niet als intussen op Stop is geklikt
    }, RETRY_DELAY);
  }

  // Verwerk de pagina die nu in beeld staat.
  function handlePage(state) {
    check($(DAY_FIELD), "Het datumfilter is er niet. Ben je nog ingelogd?");
    check($(REISTYPE)?.value === FILTER[state.phase], "Het filter Reistype klopt niet. Gestopt.");
    check(activePage() === state.page, `Verwacht pagina ${state.page}. Gestopt.`);
    const [year, month] = state.month.split("-");
    const inMonth = new RegExp(`^\\d{2}-${month}-${year}$`);
    const rows = journeys();
    check(rows.every((r) => inMonth.test(dateOf(r))),
      "De lijst toont reizen van buiten de maand. Gestopt.");
    const todo = rows.filter((r) => $(TODO, r));

    if (state.phase === "count") {
      for (const row of rows) {
        const kind = category(texts(row, ".product-type").join(" "));
        state.counts[kind] += 1;
        if (kind !== "train" && kind !== "btm") continue;
        state.types[TYPES.find((type) => isMarked(row, type)) || "Onbekend"] += 1;
        if (!state.travelled.includes(dateOf(row))) state.travelled.push(dateOf(row));
      }
    } else if (state.phase === "scan") {
      state.found.push(...todo.map((r) => ({ key: tripKey(r), ...describe(r) })));
    } else if (state.phase === "mark" && todo.length) {
      markPage(state, rows, todo);
      return;
    } else if (state.phase === "verify") {
      state.done.push(...rows.filter((r) => isMarked(r, state.choice)).map(tripKey));
    }
    nextPage(state);
  }

  // "Markeer Alles" raakt elke reis in beeld, dus eerst alles in beeld controleren.
  function markPage(state, rows, todo) {
    check(rows.every((r) => !$(".facet-on", r)),
      "In beeld staat een reis die al een keuze heeft. Gestopt.");
    const keys = todo.map(tripKey);
    const unsaved = keys.filter((k) => state.marked.includes(k));
    if (unsaved.length && (state.retries || 0) < RETRIES) {
      retry(state);
      return;
    }
    check(!unsaved.length, `Niet opgeslagen als ${state.choice}: ` + unsaved.join("; "));
    const unknown = keys.filter((k) => !state.approved.includes(k));
    check(!unknown.length, "Niet in de bevestigde lijst: " + unknown.join("; "));
    check(CHOICES[state.choice], "Onbekende keuze. Gestopt.");
    clickAndWait({ ...state, marking: keys, retries: 0 }, "marked", markAllLink(state.choice));
  }

  // Na "Markeer Alles": filter opnieuw en ga verder met de eerste pagina. Zo maakt het
  // niet uit of gemarkeerde reizen meteen uit de lijst verdwijnen.
  function afterMark(state) {
    const wrong = journeys().filter((r) =>
      state.marking.includes(tripKey(r)) && $(".facet-on", r) && !isMarked(r, state.choice));
    check(!wrong.length,
      `Anders gemarkeerd dan ${state.choice}: ` + wrong.map(tripKey).join("; "));
    submitFilter({ ...state, marked: [...state.marked, ...state.marking] });
  }

  function nextPage(state) {
    const forward = forwardLink();
    if (forward) {
      clickAndWait({ ...state, page: state.page + 1 }, "page", forward);
    } else {
      finishPass(state);
    }
  }

  function finishPass(state) {
    if (state.phase === "count") {
      startPass(state, "scan");
    } else if (state.phase === "scan") {
      const review = { ...state, phase: "review", expect: null };
      save(review);
      setMinimised(false);
      show(review);
    } else if (state.phase === "mark") {
      startPass({ ...state, done: [], retries: 0 }, "verify");
    } else {
      const missing = state.approved.filter((k) => !state.done.includes(k));
      if (missing.length && (state.retries || 0) < RETRIES) {
        retry({ ...state, done: [] });
        return;
      }
      clear();
      check(!missing.length,
        `Let op, niet als ${state.choice} gemarkeerd: ` + missing.join("; "));
      setMinimised(false);
      show({ ...state, phase: "done" });
    }
  }

  function run(step) {
    try {
      step();
    } catch (error) {
      clear();
      showError(error.message);
    }
  }

  // --- het paneel ---

  const host = document.createElement("div");
  const shadow = host.attachShadow({ mode: "open" });

  function element(tag, properties = {}, ...children) {
    const node = Object.assign(document.createElement(tag), properties);
    node.append(...children);
    return node;
  }

  const button = (label, onclick, className = "") =>
    element("button", { type: "button", textContent: label, onclick, className });

  // De gekozen maand geldt tot de kalendermaand verandert. Daarna is de vorige maand
  // weer de standaard, anders staat bij de volgende ronde de oude maand er nog.
  const thisMonth = () => isoDay(today()).slice(0, 7);
  function rememberedMonth() {
    const [chosenIn, month] = (localStorage.getItem(MONTH) || "").split(" ");
    return chosenIn === thisMonth() ? month : null;
  }

  function choiceSelect(selected) {
    const select = element("select", { name: "choice" },
      ...Object.keys(CHOICES).map((c) => element("option", { value: c, textContent: c })));
    select.value = Object.hasOwn(CHOICES, selected) ? selected : DEFAULT_CHOICE;
    return select;
  }

  const STYLE = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .panel { position: fixed; right: 16px; bottom: 16px; z-index: 2147483647;
      display: flex; flex-direction: column; width: min(520px, calc(100vw - 32px));
      max-height: min(720px, calc(100vh - 32px)); overflow: hidden; border-radius: 14px;
      background: #fff; color: #17212b; box-shadow: 0 12px 40px #0003, 0 0 0 1px #0000001a;
      font: 14px/1.45 system-ui, sans-serif; }
    header { display: flex; align-items: center; gap: 10px; padding: 12px 16px;
      background: #0f6e6e; color: #fff; cursor: grab; user-select: none; touch-action: none; }
    header.dragging { cursor: grabbing; }
    h1 { margin: 0; font-size: 15px; font-weight: 600; }
    header small { margin-left: auto; opacity: 0.85; font-size: 12px; }
    header button.minimise { flex: none; width: 28px; height: 28px; padding: 0; border: 0;
      background: #ffffff26; color: #fff; font-size: 18px; line-height: 1; }
    header button.minimise:hover { background: #ffffff4d; }
    .panel.minimised { width: auto; }
    .panel.minimised .body, .panel.minimised footer, .panel.minimised header small {
      display: none; }
    .panel.minimised header button.minimise { margin-left: 12px; }
    .body { min-height: 0; overflow: auto; padding: 16px; }
    .form { display: grid; gap: 12px; }
    .form label { display: grid; grid-template-columns: 1fr 190px; align-items: center; gap: 12px; }
    input, select { height: 34px; padding: 0 8px; border: 1px solid #c8d0d6; border-radius: 8px;
      background: #fff; color: inherit; font: inherit; }
    h2 { margin: 12px 0 4px; font-size: 12px; font-weight: 600; color: #5b6772; }
    h2:first-child { margin-top: 0; }
    ul { margin: 0; padding: 0; list-style: none; }
    li { padding: 8px 10px; border: 1px solid #e3e8eb; border-bottom: 0; }
    li:first-child { border-radius: 8px 8px 0 0; }
    li:last-child { border-bottom: 1px solid #e3e8eb; border-radius: 0 0 8px 8px; }
    li:only-child { border-radius: 8px; }
    .route { font-weight: 500; }
    .meta { color: #5b6772; font-size: 12px; }
    .tiles { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
    .tiles.types { grid-template-columns: repeat(4, 1fr); margin-top: 8px; }
    .tile { padding: 8px; border-radius: 10px; background: #eef6f6; text-align: center; }
    .tile strong { display: block; font-size: 22px; line-height: 1.2; color: #0f6e6e; }
    .tile span { font-size: 12px; color: #5b6772; }
    .note { flex-basis: 100%; margin: 0; white-space: pre-line; font-size: 12px; color: #5b6772; }
    .split { margin: 16px 0; text-align: center; font-size: 13px; font-weight: 600; }
    .banner { margin: 0 0 12px; padding: 10px 12px; border-radius: 8px;
      background: #e8f6ec; color: #1d6b34; }
    .banner.error { background: #fdecee; color: #a1001c; }
    .banner.warning { background: #fff4d6; color: #6b4a00; }
    .empty { padding: 24px 0; text-align: center; color: #5b6772; }
    /* Zonder reizen horen de verdeling en de melding bij elkaar. */
    .split:has(+ .empty) { margin: 32px 0 4px; }
    .split + .empty { margin: 0; padding-top: 0; }
    .progress { display: flex; align-items: center; gap: 12px; margin: 0; }
    .spinner { width: 20px; height: 20px; flex: none; border-radius: 50%;
      border: 3px solid #d5e8e8; border-top-color: #0f6e6e; animation: spin 0.8s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    footer { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center;
      gap: 8px; padding: 12px 16px; border-top: 1px solid #e3e8eb; background: #f7f9fa; }
    footer label { display: flex; flex-basis: 100%; justify-content: flex-end;
      align-items: center; gap: 8px; font-size: 13px; }
    button { height: 36px; padding: 0 14px; cursor: pointer; border: 1px solid #c8d0d6;
      border-radius: 8px; background: #fff; color: inherit; font: inherit; }
    button:hover { background: #eef2f4; }
    button.primary { border-color: #0f6e6e; background: #0f6e6e; color: #fff; font-weight: 600; }
    button.primary:hover { background: #0b5656; }
    :focus-visible { outline: 3px solid #f2b705; outline-offset: 2px; }
    button:disabled { opacity: 0.5; cursor: default; }`;

  const setMinimised = (minimised) => localStorage.setItem(MINIMISED, minimised ? "1" : "");

  // Klapt het paneel in tot alleen de titelbalk, en weer uit.
  function minimiseButton() {
    const toggle = button("", () => {
      setMinimised(!localStorage.getItem(MINIMISED));
      apply();
      placePanel(shadow.querySelector(".panel"), true);
    }, "minimise");
    function apply() {
      const minimised = Boolean(localStorage.getItem(MINIMISED));
      shadow.querySelector(".panel").classList.toggle("minimised", minimised);
      toggle.textContent = minimised ? "+" : "–";
      toggle.title = minimised ? "Uitklappen" : "Minimaliseren";
      toggle.ariaLabel = toggle.title;
    }
    return { toggle, apply };
  }

  // De afstand tot de rechter- en onderrand blijft bewaard, want de pagina laadt steeds opnieuw.
  // Past het paneel niet meer op de plek (uitklappen, kleiner venster), dan schuift het terug in beeld.
  function placePanel(panelElement, save = false) {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(POSITION)) || {}; } catch { /* standaardplek */ }
    if (!Number.isFinite(saved.right) || !Number.isFinite(saved.bottom)) return;
    const rect = panelElement.getBoundingClientRect();
    const right = Math.min(Math.max(saved.right, 0), Math.max(innerWidth - rect.width, 0));
    const bottom = Math.min(Math.max(saved.bottom, 0), Math.max(innerHeight - rect.height, 0));
    panelElement.style.right = `${right}px`;
    panelElement.style.bottom = `${bottom}px`;
    if (save) localStorage.setItem(POSITION, JSON.stringify({ right, bottom }));
  }

  // Sleep het paneel aan de titelbalk weg van de plek die je op de pagina nodig hebt.
  // Een dubbelklik zet het terug op de standaardplek.
  function makeDraggable(panelElement, header) {
    header.title = "Sleep om te verplaatsen, dubbelklik om terug te zetten";
    header.addEventListener("dblclick", (event) => {
      if (event.target.closest("button")) return;
      localStorage.removeItem(POSITION);
      panelElement.style.right = "";
      panelElement.style.bottom = "";
    });
    header.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || event.target.closest("button")) return;
      const rect = panelElement.getBoundingClientRect();
      const start = { x: event.clientX, y: event.clientY,
        right: innerWidth - rect.right, bottom: innerHeight - rect.bottom };
      header.setPointerCapture(event.pointerId);
      header.classList.add("dragging");
      const move = (e) => {
        const right = Math.min(Math.max(start.right - (e.clientX - start.x), 0),
          Math.max(innerWidth - rect.width, 0));
        const bottom = Math.min(Math.max(start.bottom - (e.clientY - start.y), 0),
          Math.max(innerHeight - rect.height, 0));
        panelElement.style.right = `${right}px`;
        panelElement.style.bottom = `${bottom}px`;
      };
      const end = () => {
        header.classList.remove("dragging");
        header.removeEventListener("pointermove", move);
        header.removeEventListener("pointerup", end);
        header.removeEventListener("pointercancel", end);
        localStorage.setItem(POSITION, JSON.stringify({
          right: parseFloat(panelElement.style.right) || 0,
          bottom: parseFloat(panelElement.style.bottom) || 0 }));
      };
      header.addEventListener("pointermove", move);
      header.addEventListener("pointerup", end);
      header.addEventListener("pointercancel", end);
    });
  }

  addEventListener("resize", () => {
    const panelElement = shadow.querySelector(".panel");
    if (panelElement) placePanel(panelElement);
  });

  // Knoppen (en de keuze erbij) komen in de voet, de rest in het schuivende midden.
  function panel(subtitle, ...children) {
    const inFooter = (child) =>
      child instanceof HTMLButtonElement || child.classList?.contains("action");
    const minimise = minimiseButton();
    const header = element("header", {},
      element("h1", { textContent: "Reizen Markeren NS" }),
      element("small", { textContent: subtitle }),
      minimise.toggle);
    const panelElement = element("div", { className: "panel" }, header,
      element("div", { className: "body" }, ...children.filter((c) => !inFooter(c))),
      element("footer", {}, ...children.filter(inFooter)));
    shadow.replaceChildren(element("style", { textContent: STYLE }), panelElement);
    makeDraggable(panelElement, header);
    minimise.apply();
    if (!host.isConnected) document.body.append(host);
    placePanel(panelElement);
  }

  const monthName = (month) => {
    const [y, m] = month.split("-").map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString("nl-NL", { month: "long", year: "numeric" });
  };

  const weekday = (day) => {
    const [d, m, y] = day.split("-").map(Number);
    return new Date(y, m - 1, d).toLocaleDateString("nl-NL",
      { weekday: "long", day: "numeric", month: "long" });
  };

  const reizen = (n) => `${n} ${n === 1 ? "reis" : "reizen"}`;

  // Hoe de regels van de maand verdeeld zijn, zodat de aantallen na te rekenen zijn.
  function split({ train, btm, correction, other }) {
    const parts = [`${train} trein`, `${btm} bus/tram/metro`];
    if (correction) parts.push(`${correction} ${correction === 1 ? "correctie" : "correcties"}`);
    if (other) parts.push(`${other} overig`);
    return element("p", { className: "split", textContent: parts.join(" · ") });
  }

  function incompleteWarning(month) {
    const { last, incomplete } = monthRange(month);
    if (!incomplete) return [];
    return [element("p", { className: "banner warning" },
      element("strong", { textContent: "Deze maand is nog niet compleet." }),
      ` Getoond t/m ${nlDay(last)}.`,
      element("br"),
      "Er kunnen nog reizen bij komen; " +
      "controleer de maand na afloop opnieuw.")];
  }

  // De reizen, gegroepeerd per dag.
  function tripList(trips) {
    const days = new Map();
    for (const trip of trips) {
      if (!days.has(trip.date)) days.set(trip.date, []);
      days.get(trip.date).push(trip);
    }
    return [...days].flatMap(([day, list]) => [
      element("h2", { textContent: weekday(day) }),
      element("ul", {}, ...list.map((trip) => element("li", {},
        element("div", { className: "route", textContent: trip.route }),
        element("div", { className: "meta",
          textContent: [trip.times, trip.product].filter(Boolean).join(" · ") })))),
    ]);
  }

  // Bij een onvolledige maand noemt de waarschuwing al de periode, dus hier niet nog eens.
  function perWeek(month, workdays) {
    const text = `bij ${workdays} werkdagen per week.`;
    const name = monthRange(month).incomplete ? "" : `${monthName(month)}, `;
    const line = name + text;
    return line.charAt(0).toUpperCase() + line.slice(1);
  }

  const tile = (value, label) => element("div", { className: "tile" },
    element("strong", { textContent: value }), element("span", { textContent: label }));

  // Aantal reizen per Reistype.
  const typeTiles = (types) => element("div", { className: "tiles types" },
    ...["WoonWerk", "Zakelijk", "Prive", "Onbekend"].map((type) => tile(types[type], type)));

  function dayTiles(state) {
    const days = daySummary(state.travelled, state.month, state.workdays);
    const weekend = days.weekend.length ? "Gereisd in het weekend (niet meegeteld): " +
      days.weekend.map((d) => d.slice(0, 5)).join(", ") + ". " : "";
    return [
      element("div", { className: "tiles" }, tile(days.expected, "werkdagen"),
        tile(days.travelDays, "gereisd"), tile(days.homeDays, "thuiswerk")),
      element("p", { className: "note action", textContent:
        `${perWeek(state.month, state.workdays)} ${weekend}` +
        "\nFeestdagen, vakantie en ziekte zijn niet meegerekend." }),
    ];
  }

  function showStart(message) {
    if (!$(DAY_FIELD)) {
      panel("", ...(message ? [message] : []),
        button("Ga naar mijn reizen", () => location.assign(TRAVEL_URL), "primary"));
      return;
    }
    const month = element("input", { type: "month",
      value: rememberedMonth() || previousMonth(),
      max: thisMonth() });
    const workdays = element("select", {},
      ...[1, 2, 3, 4, 5].map((n) => element("option", { value: n, textContent: n })));
    workdays.value = localStorage.getItem(WORKDAYS) || "5";
    const choice = choiceSelect(localStorage.getItem(CHOICE));
    const start = () => run(() => {
      check(/^\d{4}-\d{2}$/.test(month.value), "Kies een maand.");
      check(monthRange(month.value).first <= today(), "Die maand ligt in de toekomst.");
      localStorage.setItem(WORKDAYS, workdays.value);
      localStorage.setItem(CHOICE, choice.value);
      localStorage.setItem(MONTH, `${thisMonth()} ${month.value}`);
      startPass({ month: month.value, workdays: Number(workdays.value),
        choice: choice.value, travelled: [],
        counts: { train: 0, btm: 0, correction: 0, other: 0 },
        types: Object.fromEntries(TYPES.map((type) => [type, 0])) }, "count");
    });
    panel(
      "",
      ...(message ? [message] : []),
      element("div", { className: "form" },
        element("label", {}, "Maand", month),
        element("label", {}, "Markeer als", choice),
        element("label", {}, "Werkdagen per week", workdays)),
      button("Toon reizen", start, "primary"),
    );
  }

  function showError(message) {
    setMinimised(false);
    showStart(element("p", { className: "banner error", textContent: message }));
  }

  function show(state) {
    const stop = button("Stop", () => { clear(); location.reload(); });
    if (state.phase === "review") {
      const count = state.found.length;
      const label = () => `Markeer ${count} reizen als ${state.choice}`;
      const confirm = button(label(), () => run(() => {
        confirm.disabled = true;
        localStorage.setItem(CHOICE, state.choice);
        startPass({ ...state, approved: state.found.map((t) => t.key), marked: [] }, "mark");
      }), "primary");
      // Hier kun je de keuze nog aanpassen, zonder de reizen opnieuw te lezen.
      const choice = choiceSelect(state.choice);
      choice.onchange = () => {
        state.choice = choice.value;
        save(state);
        confirm.textContent = label();
      };
      panel(
        `${monthName(state.month)} · ${reizen(state.counts.train + state.counts.btm)}, ${count} te markeren`,
        ...incompleteWarning(state.month),
        ...dayTiles(state),
        typeTiles(state.types),
        split(state.counts),
        ...(count ? tripList(state.found) :
          [element("p", { className: "empty", textContent: "Geen reizen te markeren." })]),
        ...(count ? [element("label", { className: "action" }, "Markeer als ", choice), confirm] : []),
        button("Terug", () => { clear(); showStart(); }),
      );
    } else if (state.phase === "done") {
      showStart(element("p", { className: "banner",
        textContent: `Alle ${state.approved.length} reizen zijn gemarkeerd als ${state.choice}.` }));
    } else {
      const doing = { count: "Reisdagen tellen", scan: "Reizen lezen", mark: "Markeren",
        verify: "Controleren" };
      panel(monthName(state.month), element("p", { className: "progress" },
        element("span", { className: "spinner" }),
        state.retries ? `Wachten tot NS de markering toont (${state.retries}/${RETRIES})…`
          : `${doing[state.phase]}, pagina ${state.page || 1}…`), stop);
    }
  }

  // --- verder gaan na het laden ---

  const state = load();
  if (!state) {
    showStart();
  } else if (state.phase === "review") {
    show(state);
  } else if (Date.now() - state.time > MAX_AGE) {
    clear();
    showError("Een eerdere run is onderbroken. Er is niet verder geklikt.");
  } else {
    show(state);
    run(() => (state.expect === "marked" ? afterMark : handlePage)(state));
  }
})();
