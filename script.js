"use strict";

(() => {
  const STORAGE_KEY = "rashody-v1";
  const DEFAULT_CATEGORIES = ["Еда", "Транспорт", "Дом"];
  const NEW_CATEGORY = "__new__";
  const $ = (id) => document.getElementById(id);
  const form = $("expense-form");
  const amount = $("amount");
  const category = $("category");
  const newCategory = $("new-category");
  const date = $("date");
  const comment = $("comment");
  const from = $("period-from");
  const to = $("period-to");
  let expenses = [];
  let categories = [...DEFAULT_CATEGORIES];
  let activePeriod = "all";
  let currentDay = "";
  let storageBroken = false;

  function localDate(value = new Date()) {
    return `${String(value.getFullYear()).padStart(4, "0")}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
  }

  function validDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
    const parsed = new Date(`${value}T12:00:00`);
    return Number.isFinite(parsed.getTime()) && localDate(parsed) === value;
  }

  function parseAmount(value) {
    const trimmed = value.trim();
    if (!/^(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)$/.test(trimmed)) return null;
    const result = Number(trimmed.replace(/[ \u00a0\u202f]/g, ""));
    return Number.isSafeInteger(result) && result > 0 ? result : null;
  }

  function money(value) {
    return `${String(value).replace(/\B(?=(\d{3})+(?!\d))/g, " ")} ₸`;
  }

  function categoryKey(value) { return value.trim().toLocaleLowerCase("ru"); }

  function showStorageError(message) {
    $("storage-error").textContent = message;
    $("storage-error").hidden = false;
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw === null) return;
      const saved = JSON.parse(raw);
      if (!saved || !Array.isArray(saved.categories) || !Array.isArray(saved.expenses)) throw new Error("storage");
      const loadedCategories = [...DEFAULT_CATEGORIES];
      for (const name of saved.categories) {
        if (typeof name !== "string" || !name.trim()) throw new Error("category");
        if (!loadedCategories.some((item) => categoryKey(item) === categoryKey(name))) loadedCategories.push(name.trim());
      }
      let total = 0;
      for (const item of saved.expenses) {
        if (!item || !Number.isSafeInteger(item.amount) || item.amount <= 0 || typeof item.date !== "string" || !validDate(item.date) || typeof item.category !== "string" || !loadedCategories.includes(item.category) || typeof item.comment !== "string") throw new Error("expense");
        total += item.amount;
        if (!Number.isSafeInteger(total)) throw new Error("total");
      }
      categories = loadedCategories;
      expenses = saved.expenses.map(({ amount, category, date, comment }) => ({ amount, category, date, comment }));
    } catch {
      storageBroken = true;
      showStorageError("Не удалось прочитать сохранённые данные. Они не изменены. Проверьте доступ к хранилищу и обновите страницу.");
    }
  }

  function renderCategories(selected = categories[0]) {
    category.replaceChildren();
    categories.forEach((name, index) => {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent = name;
      option.selected = name === selected;
      category.append(option);
    });
    const addOption = document.createElement("option");
    addOption.value = NEW_CATEGORY;
    addOption.textContent = "Добавить категорию";
    category.append(addOption);
  }

  function fieldError(input, message, errorId) {
    input.setAttribute("aria-invalid", message ? "true" : "false");
    $(errorId).textContent = message;
  }

  function setPeriod(period) {
    activePeriod = period;
    const today = localDate();
    if (period === "all") { from.value = ""; to.value = ""; }
    else {
      to.value = today;
      if (period === "month") {
        from.value = `${today.slice(0, 7)}-01`;
        const end = new Date(`${from.value}T12:00:00`);
        end.setMonth(end.getMonth() + 1, 0);
        to.value = localDate(end);
      } else {
        const start = new Date(`${today}T12:00:00`);
        start.setDate(start.getDate() - Number(period) + 1);
        from.value = localDate(start);
      }
    }
    document.querySelectorAll("[data-period]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.period === period)));
    renderList();
  }

  function renderList() {
    const invalid = (from.value && !validDate(from.value)) || (to.value && !validDate(to.value)) || (from.value && to.value && from.value > to.value) || from.validity.badInput || to.validity.badInput;
    $("period-error").textContent = invalid ? "Укажите верный период: дата «С» не позже даты «По»." : "";
    from.setAttribute("aria-invalid", String(Boolean(invalid)));
    to.setAttribute("aria-invalid", String(Boolean(invalid)));
    const visible = invalid ? [] : expenses.map((item, index) => ({ ...item, index })).filter((item) => (!from.value || item.date >= from.value) && (!to.value || item.date <= to.value)).sort((a, b) => b.date.localeCompare(a.date) || b.index - a.index);
    $("period-total").textContent = invalid ? "—" : money(visible.reduce((sum, item) => sum + item.amount, 0));
    $("expense-count").textContent = `Записей: ${visible.length}`;
    $("empty-state").hidden = visible.length > 0 || Boolean(invalid);
    $("empty-state").textContent = expenses.length === 0 ? "Пока нет трат" : "За этот период трат нет";
    const list = $("expense-list");
    list.replaceChildren();
    for (const item of visible) {
      const row = document.createElement("li");
      row.className = "expense";
      const categoryText = document.createElement("span");
      categoryText.className = "expense-category";
      categoryText.textContent = item.category;
      const amountText = document.createElement("span");
      amountText.className = "expense-amount";
      amountText.textContent = money(item.amount);
      const dateText = document.createElement("time");
      dateText.className = "expense-date";
      dateText.dateTime = item.date;
      dateText.textContent = item.date.split("-").reverse().join(".");
      row.append(categoryText, amountText, dateText);
      if (item.comment) {
        const note = document.createElement("span");
        note.className = "expense-comment";
        note.textContent = item.comment;
        row.append(note);
      }
      list.append(row);
    }
  }

  function renderMonth() {
    const today = localDate();
    currentDay = today;
    $("month-name").textContent = new Intl.DateTimeFormat("ru", { month: "long", year: "numeric" }).format(new Date(`${today}T12:00:00`));
    $("month-total").textContent = money(expenses.filter((item) => item.date.slice(0, 7) === today.slice(0, 7)).reduce((sum, item) => sum + item.amount, 0));
  }

  category.addEventListener("change", () => {
    const isNew = category.value === NEW_CATEGORY;
    $("new-category-field").hidden = !isNew;
    fieldError(category, "", "category-error");
    newCategory.setAttribute("aria-invalid", "false");
    if (isNew) newCategory.focus();
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    $("save-status").textContent = "";
    const value = parseAmount(amount.value);
    const allTotal = expenses.reduce((sum, item) => sum + item.amount, 0);
    const amountMessage = value === null ? "Введите целую сумму больше нуля, например 5 000." : !Number.isSafeInteger(allTotal + value) ? "Сумма слишком велика для точного подсчёта." : "";
    const isNew = category.value === NEW_CATEGORY;
    const enteredName = newCategory.value.trim();
    const existing = isNew ? categories.find((name) => categoryKey(name) === categoryKey(enteredName)) : /^\d+$/.test(category.value) ? categories[Number(category.value)] : undefined;
    const selected = isNew ? (existing || enteredName) : existing;
    const categoryMessage = selected ? "" : "Выберите категорию или введите её название.";
    const dateMessage = validDate(date.value) ? "" : "Укажите действительную дату.";
    fieldError(amount, amountMessage, "amount-error");
    fieldError(category, categoryMessage, "category-error");
    newCategory.setAttribute("aria-invalid", String(isNew && Boolean(categoryMessage)));
    fieldError(date, dateMessage, "date-error");
    if (amountMessage || categoryMessage || dateMessage) {
      (amountMessage ? amount : categoryMessage ? (isNew ? newCategory : category) : date).focus();
      return;
    }
    if (storageBroken) { showStorageError("Сохранение недоступно: сначала восстановите доступ к данным и обновите страницу."); return; }
    const nextCategories = isNew && !existing ? [...categories, selected] : [...categories];
    const nextExpenses = [...expenses, { amount: value, category: selected, date: date.value, comment: comment.value.trim() }];
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ categories: nextCategories, expenses: nextExpenses }));
    } catch {
      showStorageError("Не удалось сохранить трату. Проверьте свободное место и разрешение на хранение данных. Поля формы сохранены.");
      return;
    }
    categories = nextCategories;
    expenses = nextExpenses;
    $("storage-error").hidden = true;
    renderCategories(selected);
    $("new-category-field").hidden = true;
    newCategory.value = "";
    amount.value = "";
    comment.value = "";
    renderMonth();
    renderList();
    $("save-status").textContent = "Трата сохранена.";
    amount.focus();
  });

  document.querySelectorAll("[data-period]").forEach((button) => button.addEventListener("click", () => setPeriod(button.dataset.period)));
  [from, to].forEach((input) => input.addEventListener("input", () => {
    activePeriod = "custom";
    document.querySelectorAll("[data-period]").forEach((button) => button.setAttribute("aria-pressed", "false"));
    renderList();
  }));

  function refreshDay() {
    if (currentDay === localDate()) return;
    if (date.value === currentDay) date.value = localDate();
    renderMonth();
    if (activePeriod !== "custom") setPeriod(activePeriod);
  }

  load();
  date.value = localDate();
  renderCategories();
  renderMonth();
  renderList();
  window.addEventListener("focus", refreshDay);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshDay(); });
  setInterval(refreshDay, 30000);
})();
