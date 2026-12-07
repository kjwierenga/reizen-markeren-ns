// Markeer de reizen van een maand in Mijn NS Zakelijk als WoonWerk, Zakelijk of Prive.
//
// Elke klik op de NS-site laadt de hele pagina opnieuw. Daarom staat de voortgang
// in sessionStorage (per tabblad) en doet elke geladen pagina precies één stap.
// Er wordt nooit verder geklikt voordat de nieuwe pagina er is.
(() => {
  "use strict";

  const TRAVEL_URL = "https://www.ns.nl/mijnnszakelijk/wicket/bookmarkable/" +
    "nl.ns.cupz.web.component.menu.HybrisTravelHistoryShortCutPage";
  const STATE = "ns-zakelijk-state";
  const WORKDAYS = "ns-zakelijk-workdays";
  const CHOICE = "ns-zakelijk-choice";
  // Een onderbroken run mag later niet vanzelf verder klikken.
  const MAX_AGE = 2 * 60 * 1000;
  const RELOAD_TIMEOUT = 30 * 1000;

  // Een reis zonder keuze heeft een link voor elk van de drie keuzes.
  const TODO = 'a[title="Markeer als Zakenreis"]';
  // "Markeer Alles" geldt voor de reizen die in beeld staan (één pagina).
  // De sleutel is de tekst op de NS-site, de waarde het einde van de link.
  const CHOICES = { WoonWerk: "allCommuting", Zakelijk: "allBusiness", Prive: "allPrivate" };
  const DEFAULT_CHOICE = "WoonWerk";
  const markAllLink = (choice) => $(`a[href$="showHideAllBusinessPrivate-${CHOICES[choice]}"]`);
  const DAY_FIELD = 'input[name="afterDateTime:dayField"]';
  const TRAVEL = /Treinreizen|Bus, Tram en Metro/;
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
    const last = new Date(y, m, 0);
    return { first, last: last < today() ? last : today() };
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
    const lines = [
      `Werkdagen t/m ${nlDay(last)} bij ${workdays} per week: ${expected}`,
      `  gereisd:    ${travelDays}`,
      `  thuiswerk:  ${Math.max(expected - travelDays, 0)}`,
    ];
    const weekend = travelled.filter((day) => {
      const [d, m, y] = day.split("-").map(Number);
      return new Date(y, m - 1, d).getDay() % 6 === 0;
    }).sort();
    if (weekend.length) {
      lines.push("Gereisd in het weekend (niet meegeteld): " +
        weekend.map((d) => d.slice(0, 5)).join(", "));
    }
    lines.push("Feestdagen, vakantie en ziekte zijn niet afgetrokken.");
    return lines.join("\n");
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

  function describe(row) {
    const places = texts(row, ".location")
      .map((t) => t.replace(/^(Check-in en -uit:|\d{1,2}:\d{2})\s*/, ""));
    return `${dateOf(row)}  ${texts(row, ".product-type").join(" ")}: ${places.join(" - ")}`;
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
        if (TRAVEL.test(texts(row, ".product-type").join(" ")) &&
            !state.travelled.includes(dateOf(row))) {
          state.travelled.push(dateOf(row));
        }
      }
    } else if (state.phase === "scan") {
      state.found.push(...todo.map((r) => ({ key: tripKey(r), text: describe(r) })));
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
    check(!unsaved.length, `Niet opgeslagen als ${state.choice}: ` + unsaved.join("; "));
    const unknown = keys.filter((k) => !state.approved.includes(k));
    check(!unknown.length, "Niet in de bevestigde lijst: " + unknown.join("; "));
    check(CHOICES[state.choice], "Onbekende keuze. Gestopt.");
    clickAndWait({ ...state, marking: keys }, "marked", markAllLink(state.choice));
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
      show(review);
    } else if (state.phase === "mark") {
      startPass({ ...state, done: [] }, "verify");
    } else {
      clear();
      const missing = state.approved.filter((k) => !state.done.includes(k));
      check(!missing.length,
        `Let op, niet als ${state.choice} gemarkeerd: ` + missing.join("; "));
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

  function choiceSelect(selected) {
    const select = element("select", { name: "choice" },
      ...Object.keys(CHOICES).map((c) => element("option", { value: c, textContent: c })));
    select.value = Object.hasOwn(CHOICES, selected) ? selected : DEFAULT_CHOICE;
    return select;
  }

  function panel(...children) {
    const style = element("style", { textContent: `
      div.panel { position: fixed; right: 16px; bottom: 16px; z-index: 2147483647;
        width: min(560px, 90vw); max-height: 80vh; overflow: auto; padding: 16px;
        background: #fff; color: #070721; border: 2px solid #003082; border-radius: 8px;
        box-shadow: 0 4px 24px #0004; font: 14px/1.4 sans-serif; }
      h1 { font-size: 16px; margin: 0 0 8px; }
      pre { white-space: pre-wrap; font-size: 12px; }
      label { margin-right: 12px; }
      div.actions { position: sticky; bottom: -16px; display: flex; justify-content: flex-end;
        flex-wrap: wrap; align-items: center;
        gap: 8px; margin: 0 -16px -16px; padding: 8px 16px 16px; background: #fff; }
      button { padding: 6px 12px; cursor: pointer; border: 1px solid #8a8a99; border-radius: 4px;
        background: #fff; color: #070721; font: inherit; }
      button.primary { padding: 8px 18px; border-color: #0063d3; background: #0063d3; color: #fff;
        font-weight: bold; box-shadow: 0 2px 6px #0063d366; }
      button.primary:hover { background: #004ea8; }
      button:focus-visible { outline: 3px solid #ffc917; outline-offset: 2px; }
      button:disabled { opacity: 0.5; cursor: default; }
      .error { color: #b00020; }` });
    // Knoppen (en de keuze erbij) staan altijd rechtsonder, ook als de lijst schuift.
    const isButton = (child) =>
      child instanceof HTMLButtonElement || child.classList?.contains("action");
    shadow.replaceChildren(style, element("div", { className: "panel" },
      element("h1", { textContent: "Reizen Markeren NS" }),
      ...children.filter((child) => !isButton(child)),
      element("div", { className: "actions" }, ...children.filter(isButton))));
    if (!host.isConnected) document.body.append(host);
  }

  function showStart(message) {
    if (!$(DAY_FIELD)) {
      panel(button("Ga naar mijn reizen", () => location.assign(TRAVEL_URL)));
      return;
    }
    const month = element("input", { type: "month", value: previousMonth(),
      max: isoDay(today()).slice(0, 7) });
    const workdays = element("select", {},
      ...[1, 2, 3, 4, 5].map((n) => element("option", { value: n, textContent: n })));
    workdays.value = localStorage.getItem(WORKDAYS) || "5";
    const choice = choiceSelect(localStorage.getItem(CHOICE));
    const start = () => run(() => {
      check(/^\d{4}-\d{2}$/.test(month.value), "Kies een maand.");
      check(monthRange(month.value).first <= today(), "Die maand ligt in de toekomst.");
      localStorage.setItem(WORKDAYS, workdays.value);
      localStorage.setItem(CHOICE, choice.value);
      startPass({ month: month.value, workdays: Number(workdays.value),
        choice: choice.value, travelled: [] }, "count");
    });
    panel(
      ...(message ? [message] : []),
      element("label", {}, "Maand ", month),
      element("label", {}, "Markeer als ", choice),
      element("label", {}, "Werkdagen per week ", workdays),
      button("Toon reizen", start, "primary"),
    );
  }

  function showError(message) {
    showStart(element("p", { className: "error", textContent: message }));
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
        element("pre", { textContent: state.found.map((t) => t.text).join("\n") ||
          "Geen reizen te markeren." }),
        element("pre", { textContent: daySummary(state.travelled, state.month, state.workdays) }),
        ...(count ? [element("label", { className: "action" }, "Markeer als ", choice), confirm] : []),
        button("Terug", () => { clear(); showStart(); }),
      );
    } else if (state.phase === "done") {
      showStart(element("p", {
        textContent: `Alle ${state.approved.length} reizen zijn gemarkeerd als ${state.choice}.` }));
    } else {
      const doing = { count: "Reisdagen tellen", scan: "Reizen lezen", mark: "Markeren",
        verify: "Controleren" };
      panel(element("p", { textContent:
        `${doing[state.phase]} van ${state.month}, pagina ${state.page || 1}…` }), stop);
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
