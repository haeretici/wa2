// Shared compact navigation dropdown for all Wild Arms 2 web apps.
// Centralizes the toolkit page registry so adding future tools updates every
// page header without widening the 300px left sidebar.

export const APP_PAGES = [
  {
    id: "map",
    label: "World Map",
    short: "Filgaia map, spots & regions",
    href: "../map/",
  },
  {
    id: "stages",
    label: "Stages",
    short: "Connected rooms, monsters & chests",
    href: "../stages/",
  },
  {
    id: "models",
    label: "Models",
    short: "3D models & battle animations",
    href: "../models/",
  },
  {
    id: "album",
    label: "Monster Album",
    short: "Battle stats, elements & AI",
    href: "../album/",
  },
  {
    id: "characters",
    label: "Character Guide",
    short: "Skills, formulas, equipment & profiles",
    href: "../characters/",
  },
  {
    id: "knight-blazer",
    label: "Knight Blazer",
    short: "Ashley transformed form skills & damage",
    href: "../characters/knight-blazer.html",
  },
  {
    id: "patches",
    label: "Patches",
    short: "Apply translation & Up HP patches to discs",
    href: "../patches/",
  },
];

export function initAppNav(rootSelector = ".app-nav") {
  const nav =
    typeof rootSelector === "string"
      ? document.querySelector(rootSelector)
      : rootSelector;
  if (!nav) return;

  const currentId = nav.dataset.current || "";
  const current =
    APP_PAGES.find((page) => page.id === currentId) || APP_PAGES[0];

  nav.innerHTML = "";

  const bar = document.createElement("div");
  bar.className = "app-nav-bar";

  const homeLink = document.createElement("a");
  homeLink.className = "app-home-btn";
  homeLink.href = "../";
  homeLink.title = "Wild Arms 2 Toolkit Home";
  homeLink.setAttribute("aria-label", "Toolkit Home");
  homeLink.textContent = "⌂";

  const dropdown = document.createElement("div");
  dropdown.className = "app-dropdown";

  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "app-nav-trigger";
  trigger.setAttribute("aria-haspopup", "true");
  trigger.setAttribute("aria-expanded", "false");

  const triggerCopy = document.createElement("span");
  triggerCopy.className = "app-nav-trigger-copy";

  const triggerKicker = document.createElement("span");
  triggerKicker.className = "app-nav-kicker";
  triggerKicker.textContent = "Tool";

  const triggerLabel = document.createElement("span");
  triggerLabel.className = "app-nav-current";
  triggerLabel.textContent = current.label;

  triggerCopy.append(triggerKicker, triggerLabel);

  const chevron = document.createElement("span");
  chevron.className = "app-nav-chevron";
  chevron.setAttribute("aria-hidden", "true");
  chevron.textContent = "▾";

  trigger.append(triggerCopy, chevron);

  const menu = document.createElement("div");
  menu.className = "app-nav-menu hidden";
  menu.setAttribute("role", "menu");

  for (const page of APP_PAGES) {
    const link = document.createElement("a");
    link.className =
      "app-nav-item" + (page.id === currentId ? " active" : "");
    link.href = page.href;
    link.setAttribute("role", "menuitem");
    if (page.id === currentId) {
      link.setAttribute("aria-current", "page");
    }

    const row = document.createElement("span");
    row.className = "app-nav-item-head";

    const title = document.createElement("span");
    title.className = "app-nav-item-title";
    title.textContent = page.label;
    row.appendChild(title);

    if (page.id === currentId) {
      const badge = document.createElement("span");
      badge.className = "app-nav-item-badge";
      badge.textContent = "Current";
      row.appendChild(badge);
    }

    const desc = document.createElement("span");
    desc.className = "app-nav-item-desc";
    desc.textContent = page.short;

    link.append(row, desc);
    menu.appendChild(link);
  }

  const divider = document.createElement("div");
  divider.className = "app-nav-divider";
  menu.appendChild(divider);

  const homeMenuItem = document.createElement("a");
  homeMenuItem.className = "app-nav-item app-nav-item-home";
  homeMenuItem.href = "../";
  homeMenuItem.setAttribute("role", "menuitem");
  const homeTitle = document.createElement("span");
  homeTitle.className = "app-nav-item-title";
  homeTitle.textContent = "Toolkit Home";
  const homeDesc = document.createElement("span");
  homeDesc.className = "app-nav-item-desc";
  homeDesc.textContent = "All Wild Arms 2 viewers & tools";
  homeMenuItem.append(homeTitle, homeDesc);
  menu.appendChild(homeMenuItem);

  dropdown.append(trigger, menu);
  bar.append(homeLink, dropdown);
  nav.appendChild(bar);

  let open = false;
  const positionMenu = () => {
    const rect = bar.getBoundingClientRect();
    menu.style.top = `${Math.round(rect.bottom + 5)}px`;
    menu.style.left = `${Math.round(rect.left)}px`;
    menu.style.width = `${Math.round(rect.width)}px`;
  };

  const setOpen = (next) => {
    open = next;
    if (open) positionMenu();
    menu.classList.toggle("hidden", !open);
    dropdown.classList.toggle("open", open);
    trigger.setAttribute("aria-expanded", String(open));
  };

  window.addEventListener("resize", () => {
    if (open) positionMenu();
  });

  trigger.addEventListener("click", (event) => {
    event.stopPropagation();
    setOpen(!open);
  });

  document.addEventListener("pointerdown", (event) => {
    if (open && !dropdown.contains(event.target)) {
      setOpen(false);
    }
  });

  dropdown.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      trigger.focus();
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) setOpen(true);
      const items = [...menu.querySelectorAll("a.app-nav-item")];
      if (!items.length) return;
      const idx = items.indexOf(document.activeElement);
      const nextIdx =
        event.key === "ArrowDown"
          ? (idx + 1) % items.length
          : (idx - 1 + items.length) % items.length;
      items[nextIdx].focus();
    }
  });
}

initAppNav();
