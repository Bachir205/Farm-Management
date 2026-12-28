// Shared behaviour for the mockup screens: system bars, icons, bottom navigation
// and the French preview (add ?lang=fr to any screen).
(function () {
  "use strict";

  // 24 x 24 stroke icons. Drawn for this project so the app needs no icon font.
  const ICONS = {
    home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/>',
    sheep:
      '<path d="M7 16a2.5 2.5 0 0 1-2-4.1 2.6 2.6 0 0 1 2.6-3.6 3 3 0 0 1 5.4-.6 2.8 2.8 0 0 1 4.2 2.6 2.6 2.6 0 0 1-1.2 5.2z"/>' +
      '<ellipse cx="19" cy="11.6" rx="2" ry="2.5" fill="currentColor"/><path d="M9 16v3.5M14 16v3.5"/>',
    egg: '<path d="M12 3.5c3.6 0 6.5 5.2 6.5 9.6a6.5 6.5 0 0 1-13 0c0-4.4 2.9-9.6 6.5-9.6z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    tasks: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 12l3 3 5-6"/>',
    grid:
      '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/>' +
      '<rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>',
    bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2.5h-15L6 16z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
    "chevron-up": '<path d="M6 15l6-6 6 6"/>',
    "chevron-down": '<path d="M6 9l6 6 6-6"/>',
    "chevron-left": '<path d="M15 5l-7 7 7 7"/>',
    "chevron-right": '<path d="M9 5l7 7-7 7"/>',
    check: '<path d="M5 12l5 5 9-10"/>',
    "check-circle": '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.8 2.8L16 9.5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    alert: '<path d="M12 4L2.8 19.5h18.4L12 4z"/><path d="M12 10v4.5M12 17.2v.1"/>',
    calendar: '<rect x="4" y="5" width="16" height="15" rx="2.5"/><path d="M4 10h16M8 3v4M16 3v4"/>',
    pill: '<path d="M5 13l8-8a4.24 4.24 0 0 1 6 6l-8 8a4.24 4.24 0 0 1-6-6z"/><path d="M9 9l6 6"/>',
    syringe:
      '<path d="M17 3l4 4"/><path d="M19 5l-3 3"/><path d="M13.5 5.5l5 5"/>' +
      '<path d="M14.4 6.4l-8 8 3.2 3.2 8-8"/><path d="M8 16l-5 5"/>',
    sack:
      '<path d="M8.5 4h7l-1.3 3.6c3 1.7 4.8 4.4 4.8 7.4 0 3.2-2.5 5-7 5s-7-1.8-7-5c0-3 1.8-5.7 4.8-7.4L8.5 4z"/>' +
      '<path d="M9.8 7.6h4.4"/>',
    heart: '<path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.3a4.3 4.3 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20z"/>',
    filter: '<path d="M4 7h16M7 12h10M10 17h4"/>',
    "cloud-off":
      '<path d="M7.5 18.5a4.5 4.5 0 0 1-.7-8.95A5.5 5.5 0 0 1 17.4 9.6a4.5 4.5 0 0 1-.4 8.9H7.5z"/><path d="M4 3.5l16 18"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
    scan:
      '<path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/>' +
      '<path d="M8 9v6M11 9v6M14 9v6M16.5 9v6"/>',
    camera:
      '<path d="M4 8.5A1.5 1.5 0 0 1 5.5 7H8l1.5-2.5h5L16 7h2.5A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5v-9z"/>' +
      '<circle cx="12" cy="13" r="3.2"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16v4z"/>',
    "trending-up": '<path d="M4 16l5-5 4 4 7-8"/><path d="M15 7h5v5"/>',
    "trending-down": '<path d="M4 8l5 5 4-4 7 8"/><path d="M15 17h5v-5"/>',
    shield: '<path d="M12 3l7 3v5.5c0 4.4-2.9 7.7-7 9.5-4.1-1.8-7-5.1-7-9.5V6l7-3z"/><path d="M12 9v6M9 12h6"/>',
    tree:
      '<circle cx="6" cy="5.5" r="2.2"/><circle cx="18" cy="5.5" r="2.2"/><circle cx="12" cy="18.5" r="2.2"/>' +
      '<path d="M6 7.7V9a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3V7.7M12 12v4.3"/>',
    male: '<circle cx="10" cy="14" r="5.5"/><path d="M14 10l6-6M15 4h5v5"/>',
    female: '<circle cx="12" cy="9" r="5.5"/><path d="M12 14.5V21M9 18h6"/>',
    droplet: '<path d="M12 3.5c3.6 4 6 7.1 6 10.5a6 6 0 0 1-12 0c0-3.4 2.4-6.5 6-10.5z"/>',
    wrench:
      '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
    fuel:
      '<rect x="4" y="4" width="10" height="16" rx="2"/><path d="M7 8h4M2.5 20h13"/>' +
      '<path d="M14 11h2a1.5 1.5 0 0 1 1.5 1.5V16a1.5 1.5 0 0 0 3 0V9l-3-3"/>',
    truck:
      '<path d="M2 6h12v11H9.5M4.5 17H2V6M14 10h4l4 4v3h-1.5M14 17h1.5"/>' +
      '<circle cx="7" cy="17.5" r="2.3"/><circle cx="18" cy="17.5" r="2.3"/>',
    wallet: '<rect x="3" y="6" width="18" height="13" rx="3"/><path d="M3 10h18M16 15h2"/>',
    chart: '<path d="M4 4v16h16"/><path d="M8 16v-4M12 16V8M16 16v-6"/>',
    users:
      '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6"/>' +
      '<path d="M16 4.7a3.5 3.5 0 0 1 0 6.6M18.5 14.6c1.9.9 3 2.9 3 5.4"/>',
    refresh:
      '<path d="M20 11a8 8 0 0 0-14.3-3.9L4 9"/><path d="M4 4v5h5"/>' +
      '<path d="M4 13a8 8 0 0 0 14.3 3.9L20 15"/><path d="M20 20v-5h-5"/>',
    globe:
      '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/>' +
      '<path d="M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/>',
    tag: '<path d="M4 4h7.5l8.5 8.5-7.5 7.5L4 11.5V4z"/><circle cx="8.5" cy="8.5" r="1.4"/>',
    scale: '<path d="M6.5 20l1.3-10.5h8.4L17.5 20z"/><circle cx="12" cy="6.3" r="3"/>',
    "minus-circle": '<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>',
    "plus-circle": '<circle cx="12" cy="12" r="9"/><path d="M8 12h8M12 8v8"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.5v.1"/>',
    file:
      '<path d="M6.5 3h7L19 8.5v11a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19.5v-15A1.5 1.5 0 0 1 6.5 3z"/>' +
      '<path d="M13.5 3v5.5H19M8.5 13h7M8.5 17h4.5"/>',
    table: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M3.5 14.5h17M9.5 9.5v10"/>',
    printer:
      '<path d="M7 8.5V4h10v4.5"/><path d="M7 17H5.5A1.5 1.5 0 0 1 4 15.5V10a1.5 1.5 0 0 1 1.5-1.5h13A1.5 1.5 0 0 1 20 10v5.5a1.5 1.5 0 0 1-1.5 1.5H17"/>' +
      '<path d="M7 13.5h10V20H7z"/>',
    download: '<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5"/><path d="M4.5 19.5h15"/>',
    share:
      '<circle cx="18" cy="5.5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="18.5" r="2.5"/>' +
      '<path d="M8.2 10.8l7.6-4.1M8.2 13.2l7.6 4.1"/>',
    key: '<circle cx="7.5" cy="16.5" r="4.5"/><path d="M10.7 13.3L20.5 3.5"/><path d="M17 7l2.5 2.5M14 10l2 2"/>',
    settings:
      '<path d="M10.26 5.01L10.68 2.59A9.5 9.5 0 0 1 13.32 2.59L13.74 5.01A7.2 7.2 0 0 1 15.71 5.83L17.72 4.41A9.5 9.5 0 0 1 19.59 6.28L18.17 8.29A7.2 7.2 0 0 1 18.99 10.26L21.41 10.68A9.5 9.5 0 0 1 21.41 13.32L18.99 13.74A7.2 7.2 0 0 1 18.17 15.71L19.59 17.72A9.5 9.5 0 0 1 17.72 19.59L15.71 18.17A7.2 7.2 0 0 1 13.74 18.99L13.32 21.41A9.5 9.5 0 0 1 10.68 21.41L10.26 18.99A7.2 7.2 0 0 1 8.29 18.17L6.28 19.59A9.5 9.5 0 0 1 4.41 17.72L5.83 15.71A7.2 7.2 0 0 1 5.01 13.74L2.59 13.32A9.5 9.5 0 0 1 2.59 10.68L5.01 10.26A7.2 7.2 0 0 1 5.83 8.29L4.41 6.28A9.5 9.5 0 0 1 6.28 4.41L8.29 5.83A7.2 7.2 0 0 1 10.26 5.01z"/>' +
      '<circle cx="12" cy="12" r="3"/>',
  };

  const TABS = [
    { id: "home", label: "Home", icon: "home", href: "home.html" },
    { id: "animals", label: "Animals", icon: "sheep", href: "animals.html" },
    { id: "add" },
    { id: "tasks", label: "Tasks", icon: "tasks", href: "tasks.html", count: "3" },
    { id: "farm", label: "Farm", icon: "grid", href: "farm.html" },
  ];

  const STATUS_BAR =
    '<div class="statusbar" aria-hidden="true"><span>9:41</span><span class="statusbar-icons">' +
    '<svg viewBox="0 0 18 12"><rect x="0" y="8" width="3" height="4" rx="1"/><rect x="5" y="5.5" width="3" height="6.5" rx="1"/>' +
    '<rect x="10" y="3" width="3" height="9" rx="1"/><rect x="15" y="0" width="3" height="12" rx="1"/></svg>' +
    '<svg viewBox="0 0 26 12"><rect x="0.75" y="0.75" width="21.5" height="10.5" rx="3" fill="none" stroke="currentColor" stroke-width="1.5"/>' +
    '<rect x="3" y="3" width="14" height="6" rx="1.5"/><rect x="24" y="4" width="2" height="4" rx="1"/></svg>' +
    "</span></div>";

  // Space the phone keeps for itself: status bar at the top, gesture bar at the bottom.
  function renderSystemBars() {
    const phone = document.querySelector(".phone");
    if (!phone) {
      return;
    }
    phone.insertAdjacentHTML("afterbegin", STATUS_BAR);
    if (!phone.querySelector("nav[data-nav]")) {
      phone.insertAdjacentHTML("beforeend", '<div class="bottom-inset" aria-hidden="true"></div>');
    }
  }

  function renderNavigation() {
    const navigation = document.querySelector("nav[data-nav]");
    if (!navigation) {
      return;
    }
    const activeTab = navigation.dataset.nav;
    const items = TABS.map((tab) => {
      if (tab.id === "add") {
        return '<a class="fab" href="quick-add.html" aria-label="Quick add"><i data-icon="plus"></i></a>';
      }
      const activeClass = tab.id === activeTab ? " is-active" : "";
      // A screen can set data-count on its <nav> to show another number, or 0 for none.
      const countValue = tab.count && navigation.dataset.count !== undefined ? navigation.dataset.count : tab.count;
      const count = countValue && countValue !== "0" ? `<span class="tab-count">${countValue}</span>` : "";
      return (
        `<a class="tab${activeClass}" href="${tab.href}">` +
        `<span class="tab-icon"><i data-icon="${tab.icon}"></i>${count}</span><span>${tab.label}</span></a>`
      );
    }).join("");
    navigation.classList.add("tabbar");
    navigation.innerHTML = `<div class="tabbar-items">${items}</div><div class="home-indicator" aria-hidden="true"></div>`;
  }

  function renderIcons() {
    document.querySelectorAll("i[data-icon]").forEach((placeholder) => {
      const template = document.createElement("template");
      const extraClasses = placeholder.className ? ` ${placeholder.className}` : "";
      template.innerHTML =
        `<svg class="icon${extraClasses}" viewBox="0 0 24 24" aria-hidden="true">` +
        `${ICONS[placeholder.dataset.icon] || ""}</svg>`;
      placeholder.replaceWith(template.content.firstChild);
    });
  }

  // Replaces every English text with its French version from translations.js.
  // An element can override the shared translation with a data-fr attribute.
  function translateToFrench() {
    const dictionary = window.MOCKUP_FRENCH || {};
    const untranslated = [];
    const normalise = (value) => value.replace(/\s+/g, " ").trim();

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    while (walker.nextNode()) {
      textNodes.push(walker.currentNode);
    }
    textNodes.forEach((node) => {
      const parent = node.parentElement;
      const english = normalise(node.nodeValue);
      if (!english || parent.closest("script, style, .statusbar")) {
        return;
      }
      if (parent.dataset.fr) {
        node.nodeValue = parent.dataset.fr;
      } else if (dictionary[english] !== undefined) {
        node.nodeValue = dictionary[english];
      } else if (/[A-Za-z]{3,}/.test(english)) {
        untranslated.push(english);
      }
    });

    document.querySelectorAll("[aria-label]").forEach((element) => {
      const english = element.getAttribute("aria-label");
      if (dictionary[english] !== undefined) {
        element.setAttribute("aria-label", dictionary[english]);
      }
    });

    document.documentElement.lang = "fr";
    document.documentElement.dataset.untranslated = untranslated.join(" | ");
  }

  // Keeps the chosen language when moving from one screen to another.
  function keepLanguageInLinks() {
    document.querySelectorAll('a[href$=".html"]').forEach((link) => {
      link.setAttribute("href", link.getAttribute("href") + window.location.search);
    });
  }

  renderSystemBars();
  renderNavigation();
  renderIcons();
  if (new URLSearchParams(window.location.search).get("lang") === "fr") {
    translateToFrench();
    keepLanguageInLinks();
  }
})();
