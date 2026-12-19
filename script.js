"use strict";

(() => {
  const tips = [
    "Записывайте траты каждый день.",
    "Проверяйте остаток бюджета перед покупкой.",
    "Разделяйте траты по категориям.",
    "Учитывайте даже небольшие покупки.",
    "Сравнивайте расходы в конце месяца."
  ];
  let tipIndex = 0;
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
  const expenseErrorFields = new Set();
  const from = $("period-from");
  const to = $("period-to");
  let expenses = [];
  let categories = [...DEFAULT_CATEGORIES];
  let budgets = {};
  let recurringTemplates = [];
  let recurringPayments = [];
  let editingRecurringId = null;
  let budgetMonth = "";
  const budgetUpdates = new Map();
  let activePeriod = "all";
  let activeCategory = null;
  let allBudgetCategories = false;
  let currentDay = "";
  let storageBroken = false;
  let savedSnapshot = null;
  let saving = false;
  let reportText = "";

  // Показывает приветствие по текущему часу и случайный совет об учёте расходов.
  function showGreeting() {
    const hour = new Date().getHours();
    let greeting = "";

    if (hour < 12) {
      greeting = "Доброе утро";
    } else if (hour < 18) {
      greeting = "Добрый день";
    } else {
      greeting = "Добрый вечер";
    }

    tipIndex = Math.floor(Math.random() * tips.length);

    $("greeting").textContent = greeting;
    $("daily-tip").textContent = "Совет дня: " + tips[tipIndex];
  }

  // Показывает следующий совет и возвращается к первому после последнего.
  function showNextTip() {
    tipIndex = tipIndex + 1;
    if (tipIndex >= tips.length) {
      tipIndex = 0;
    }
    $("daily-tip").textContent = "Совет дня: " + tips[tipIndex];
  }

  // Сворачивает и разворачивает содержимое отчёта за месяц.
  function toggleReport() {
    const content = $("report-content");
    const button = $("toggle-report");

    if (content.hidden) {
      content.hidden = false;
      button.textContent = "Свернуть";
      button.setAttribute("aria-expanded", "true");
    } else {
      content.hidden = true;
      button.textContent = "Развернуть";
      button.setAttribute("aria-expanded", "false");
    }
  }

  function localDate(value = new Date()) {
    return `${String(value.getFullYear()).padStart(4, "0")}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
  }

  function validDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
    const parsed = new Date(`${value}T12:00:00`);
    return Number.isFinite(parsed.getTime()) && localDate(parsed) === value;
  }

  function parseAmount(value, allowZero = false) {
    const trimmed = value.trim();
    if (!/^(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)$/.test(trimmed)) return null;
    const result = Number(trimmed.replace(/[ \u00a0\u202f]/g, ""));
    return Number.isSafeInteger(result) && (allowZero ? result >= 0 : result > 0) ? result : null;
  }

  // Проверяет сумму обычной траты и возвращает подсказку для неверного ввода.
  function validateExpenseAmount(value) {
    const trimmed = value.trim();
    const number = Number(trimmed.replace(/[ \u00a0\u202f]/g, ""));
    if (trimmed === "") {
      return "Введите сумму";
    } else if (!/^-?(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)$/.test(trimmed) || Number.isNaN(number) || !Number.isInteger(number)) {
      return "Введите сумму в целых тенге, например 5 000";
    } else if (number <= 0) {
      return "Введите сумму больше 0";
    } else if (number > 10000000) {
      return "Введите сумму не больше 10 000 000 ₸";
    } else if (!Number.isSafeInteger(expenses.reduce((sum, item) => sum + item.amount, 0) + number)) {
      return "Сумма слишком велика для точного подсчёта.";
    } else {
      return "";
    }
  }

  // Проверяет длину комментария и запрещает текст только из цифр.
  function validateExpenseComment(value) {
    const trimmed = value.trim();
    if (trimmed.length > 200) {
      return "Комментарий не должен быть длиннее 200 символов";
    } else if (/^[0-9]+$/.test(trimmed)) {
      return "Комментарий не должен состоять только из цифр";
    } else {
      return "";
    }
  }

  function money(value) {
    return `${String(value).replace(/\B(?=(\d{3})+(?!\d))/g, " ")} ₸`;
  }

  function formatAmountInput(value, regroup = false) {
    if (!/^[\d \u00a0\u202f]+$/.test(value) || !/\d/.test(value)) return value;
    if (!regroup && !/^(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)$/.test(value.trim())) return value;
    return value.replace(/[ \u00a0\u202f]/g, "").replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  }

  function maskAmount(input) {
    function format(event) {
      const original = input.value;
      const regroup = event && ["insertText", "deleteContentBackward", "deleteContentForward", "deleteByCut"].includes(event.inputType);
      const formatted = formatAmountInput(original, regroup);
      if (original === formatted) return;
      const start = input.selectionStart;
      const end = input.selectionEnd;
      const direction = input.selectionDirection;
      function position(offset) {
        const digits = original.slice(0, offset).replace(/\D/g, "").length;
        if (!digits) return 0;
        let seen = 0;
        let index = 0;
        while (index < formatted.length && seen < digits) {
          if (/\d/.test(formatted[index])) seen++;
          index++;
        }
        if (/[ \u00a0\u202f]/.test(original[offset - 1]) && formatted[index] === " ") index++;
        return index;
      }
      input.value = formatted;
      if (start !== null && end !== null) input.setSelectionRange(position(start), position(end), direction);
    }
    input.addEventListener("beforeinput", (event) => {
      if (event.isComposing || input.selectionStart !== input.selectionEnd) return;
      const cursor = input.selectionStart;
      const value = input.value;
      if (value !== formatAmountInput(value) || !/^\d[\d ]*$/.test(value)) return;
      // Удаление у разделителя должно убирать соседнюю цифру, а не только пробел.
      if (event.inputType === "deleteContentBackward" && value[cursor - 1] === " ") {
        input.setSelectionRange(cursor - 2, cursor - 1);
      } else if (event.inputType === "deleteContentForward" && value[cursor] === " ") {
        input.setSelectionRange(cursor + 1, cursor + 2);
      }
    });
    input.addEventListener("input", (event) => { if (!event.isComposing) format(event); });
    input.addEventListener("compositionend", format);
    format();
  }

  maskAmount(amount);
  maskAmount($("recurring-amount"));

  function categoryKey(value) { return value.trim().toLocaleLowerCase("ru"); }

  function showStorageError(message) {
    $("storage-error").textContent = message;
    $("storage-error").hidden = false;
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      savedSnapshot = raw;
      if (raw === null) return;
      const saved = JSON.parse(raw);
      if (!saved || !Array.isArray(saved.categories) || !Array.isArray(saved.expenses)) throw new Error("storage");
      const loadedCategories = [...DEFAULT_CATEGORIES];
      for (const name of saved.categories) {
        if (typeof name !== "string" || !name.trim()) throw new Error("category");
        if (!loadedCategories.some((item) => categoryKey(item) === categoryKey(name))) loadedCategories.push(name.trim());
      }
      let total = 0;
      const expensesById = new Map();
      for (const item of saved.expenses) {
        if (!item || !Number.isSafeInteger(item.amount) || item.amount <= 0 || typeof item.date !== "string" || !validDate(item.date) || typeof item.category !== "string" || !loadedCategories.includes(item.category) || typeof item.comment !== "string") throw new Error("expense");
        if (item.id !== undefined) {
          if (typeof item.id !== "string" || !item.id.trim() || expensesById.has(item.id)) throw new Error("expense-id");
          expensesById.set(item.id, item);
        }
        total += item.amount;
        if (!Number.isSafeInteger(total)) throw new Error("total");
      }
      const loadedBudgets = saved.budgets === undefined ? {} : saved.budgets;
      if (!loadedBudgets || typeof loadedBudgets !== "object" || Array.isArray(loadedBudgets)) throw new Error("budgets");
      for (const [month, limits] of Object.entries(loadedBudgets)) {
        if (!validDate(`${month}-01`) || !Array.isArray(limits)) throw new Error("budget-month");
        const seen = new Set();
        let limitTotal = 0;
        for (const item of limits) {
          if (!item || !loadedCategories.includes(item.category) || seen.has(item.category) || !Number.isSafeInteger(item.limit) || item.limit < 0) throw new Error("limit");
          seen.add(item.category);
          limitTotal += item.limit;
          if (!Number.isSafeInteger(limitTotal)) throw new Error("limit-total");
        }
      }
      const loadedTemplates = saved.recurringTemplates === undefined ? [] : saved.recurringTemplates;
      if (!Array.isArray(loadedTemplates)) throw new Error("recurring");
      const templateIds = new Set();
      for (const item of loadedTemplates) {
        if (!item || typeof item.id !== "string" || !item.id.trim() || templateIds.has(item.id) || typeof item.name !== "string" || !item.name.trim() || !Number.isSafeInteger(item.amount) || item.amount <= 0 || !loadedCategories.includes(item.category) || !Number.isInteger(item.day) || item.day < 1 || item.day > 28 || typeof item.startMonth !== "string" || !validDate(`${item.startMonth}-01`)) throw new Error("recurring-template");
        templateIds.add(item.id);
      }
      const loadedPayments = saved.recurringPayments === undefined ? [] : saved.recurringPayments;
      if (!Array.isArray(loadedPayments)) throw new Error("recurring-payments");
      const paymentKeys = new Set();
      const paidExpenseIds = new Set();
      for (const item of loadedPayments) {
        if (!item || typeof item.templateId !== "string" || !item.templateId.trim() || typeof item.month !== "string" || !validDate(`${item.month}-01`) || typeof item.name !== "string" || !item.name.trim() || !Number.isSafeInteger(item.amount) || item.amount <= 0 || !loadedCategories.includes(item.category) || !Number.isInteger(item.day) || item.day < 1 || item.day > 28 || typeof item.paidDate !== "string" || !validDate(item.paidDate) || item.paidDate.slice(0, 7) !== item.month) throw new Error("recurring-payment");
        const key = JSON.stringify([item.templateId, item.month]);
        const expense = expensesById.get(item.expenseId);
        if (paymentKeys.has(key) || paidExpenseIds.has(item.expenseId) || !expense || expense.amount !== item.amount || expense.category !== item.category || expense.date !== item.paidDate || expense.comment !== item.name) throw new Error("payment-expense");
        paymentKeys.add(key);
        paidExpenseIds.add(item.expenseId);
      }
      recurringPayments = loadedPayments.map(({ templateId, month, expenseId, name, amount, category, day, paidDate }) => ({ templateId, month, expenseId, name, amount, category, day, paidDate }));
      recurringTemplates = loadedTemplates.map(({ id, name, amount, category, day, startMonth }) => ({ id, name, amount, category, day, startMonth }));
      budgets = loadedBudgets;
      categories = loadedCategories;
      expenses = saved.expenses.map(({ amount, category, date, comment, id }) => ({ amount, category, date, comment, ...(id === undefined ? {} : { id }) }));
    } catch {
      storageBroken = true;
      showStorageError("Не удалось прочитать сохранённые данные. Они не изменены. Проверьте доступ к хранилищу и обновите страницу.");
    }
  }

  async function saveData(data, failureMessage, canSave = () => true) {
    if (saving) return false;
    if (storageBroken) {
      showStorageError("Сохранение недоступно: сначала восстановите доступ к данным и обновите страницу.");
      return false;
    }
    if (!navigator.locks) {
      showStorageError("Безопасное сохранение недоступно. Откройте страницу в обновлённом браузере.");
      return false;
    }
    saving = true;
    const expected = savedSnapshot;
    try {
      // Проверка и запись выполняются вместе: другая вкладка не вклинится между ними.
      return await navigator.locks.request(STORAGE_KEY, { ifAvailable: true }, (lock) => {
        if (!lock) {
          showStorageError("Другая вкладка сейчас сохраняет данные. Повторите сохранение. Введённые поля не очищены.");
          return false;
        }
        if (localStorage.getItem(STORAGE_KEY) !== expected) {
          showStorageError("Данные изменились в другой вкладке. Сохранение отменено. Обновите страницу и повторите ввод. Введённые поля пока не очищены.");
          return false;
        }
        if (!canSave()) return false;
        const serialized = JSON.stringify({ recurringTemplates, recurringPayments, ...data });
        localStorage.setItem(STORAGE_KEY, serialized);
        savedSnapshot = serialized;
        return true;
      });
    } catch {
      showStorageError(failureMessage);
      return false;
    } finally {
      saving = false;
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
    renderRecurringCategories();
  }

  function renderRecurringCategories() {
    const select = $("recurring-category");
    const selected = select.value;
    select.replaceChildren();
    categories.forEach((name) => {
      const option = document.createElement("option");
      option.value = name;
      option.textContent = name;
      select.append(option);
    });
    if (categories.includes(selected)) select.value = selected;
  }

  function renderRecurring(today = localDate()) {
    const month = today.slice(0, 7);
    renderRecurringEditHelp(month);
    $("recurring-month").textContent = new Intl.DateTimeFormat("ru", { month: "long", year: "numeric" }).format(new Date(`${today}T12:00:00`));
    const payments = recurringTemplates.filter((item) => item.startMonth <= month).map((template) => ({
      template,
      payment: recurringPayments.find((item) => item.templateId === template.id && item.month === month)
    })).sort((a, b) => (a.payment || a.template).day - (b.payment || b.template).day);
    $("recurring-empty").hidden = payments.length > 0;
    $("recurring-empty").textContent = recurringTemplates.length ? "В этом месяце нет регулярных платежей" : "Пока нет регулярных платежей";
    const list = $("recurring-list");
    list.replaceChildren();
    payments.forEach(({ template, payment }) => {
      const item = payment || template;
      const dueDate = `${month}-${String(item.day).padStart(2, "0")}`;
      const overdue = dueDate < today;
      const row = document.createElement("li");
      row.className = "expense grid grid-cols-2 gap-x-4 gap-y-2 border-b border-outline-variant py-4 last:border-b-0 last:pb-0";
      const name = document.createElement("span");
      name.className = "expense-category text-body font-semibold [overflow-wrap:anywhere]";
      name.textContent = item.name;
      const amount = document.createElement("span");
      amount.className = "expense-amount max-w-full text-right text-body font-semibold [overflow-wrap:anywhere]";
      amount.textContent = money(item.amount);
      const details = document.createElement("span");
      details.className = "expense-comment col-span-full mt-0 whitespace-pre-wrap text-body text-on-surface-variant [overflow-wrap:anywhere]";
      details.textContent = item.category;
      const date = document.createElement("time");
      date.className = "expense-date text-label text-on-surface-variant";
      date.dateTime = dueDate;
      date.textContent = dueDate.split("-").reverse().join(".");
      const status = document.createElement("span");
      status.className = !payment && overdue ? "recurring-payment-status error text-right text-label [overflow-wrap:anywhere] mb-0 mt-2 leading-relaxed text-error empty:hidden" : "recurring-payment-status m-0 text-right text-label [overflow-wrap:anywhere]";
      status.textContent = payment ? "Оплачен" : overdue ? "Просрочен" : "К оплате";
      row.append(name, amount, details, date, status);
      const actions = document.createElement("div");
      actions.className = "budget-actions recurring-actions flex flex-wrap gap-2 col-span-full mt-2";
      if (!payment) {
        const pay = document.createElement("button");
        pay.type = "button";
        pay.className = "recurring-pay min-h-12 min-w-11 max-w-full cursor-pointer rounded-xl border px-4 py-2 align-middle font-sans font-semibold [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-wait disabled:border-outline-variant disabled:bg-surface-container disabled:text-on-surface-variant text-label border-outline bg-surface-container-lowest text-on-surface-variant enabled:hover:bg-surface-container enabled:active:bg-primary-container col-span-full justify-self-start";
        pay.textContent = "Оплачено";
        pay.setAttribute("aria-label", `Оплачено: ${item.name}`);
        pay.addEventListener("click", () => payRecurring(template.id, month, pay));
        actions.append(pay);
      }
      const edit = document.createElement("button");
      edit.className = "min-h-12 min-w-11 max-w-full cursor-pointer rounded-xl border px-4 py-2 align-middle font-sans font-semibold [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-wait disabled:border-outline-variant disabled:bg-surface-container disabled:text-on-surface-variant text-label border-outline bg-surface-container-lowest text-on-surface-variant enabled:hover:bg-surface-container enabled:active:bg-primary-container";
      edit.id = `edit-recurring-${template.id}`;
      edit.type = "button";
      edit.textContent = "Изменить";
      edit.setAttribute("aria-label", `Изменить шаблон: ${template.name}`);
      edit.setAttribute("aria-controls", "recurring-panel");
      edit.setAttribute("aria-expanded", String(editingRecurringId === template.id));
      edit.addEventListener("click", () => editRecurring(template.id));
      const remove = document.createElement("button");
      remove.className = "min-h-12 min-w-11 max-w-full cursor-pointer rounded-xl border px-4 py-2 align-middle font-sans font-semibold [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-wait disabled:border-outline-variant disabled:bg-surface-container disabled:text-on-surface-variant text-label border-outline bg-surface-container-lowest text-on-surface-variant enabled:hover:bg-surface-container enabled:active:bg-primary-container";
      remove.type = "button";
      remove.textContent = "Удалить";
      remove.setAttribute("aria-label", `Удалить шаблон: ${template.name}`);
      remove.addEventListener("click", () => deleteRecurring(template.id));
      actions.append(edit, remove);
      row.append(actions);
      list.append(row);
    });
  }

  async function payRecurring(templateId, expectedMonth, button) {
    if (saving) return;
    $("recurring-status").textContent = "";
    const today = localDate();
    const month = today.slice(0, 7);
    refreshDay();
    if (month !== expectedMonth) {
      $("recurring-status").textContent = "Месяц изменился. Проверьте платёж и нажмите «Оплачено» снова.";
      $("open-recurring").focus();
      return;
    }
    const template = recurringTemplates.find((item) => item.id === templateId && item.startMonth <= month);
    if (!template || recurringPayments.some((item) => item.templateId === templateId && item.month === month)) return;
    const allTotal = expenses.reduce((sum, item) => sum + item.amount, 0);
    if (!Number.isSafeInteger(allTotal + template.amount)) {
      showStorageError("Сумма слишком велика для точного подсчёта. Оплата не записана.");
      return;
    }
    const expenseId = crypto.randomUUID();
    const nextExpenses = [...expenses, { id: expenseId, amount: template.amount, category: template.category, date: today, comment: template.name }];
    const nextPayments = [...recurringPayments, { templateId, month, expenseId, name: template.name, amount: template.amount, category: template.category, day: template.day, paidDate: today }];
    button.disabled = true;
    const saved = await saveData({ categories, expenses: nextExpenses, budgets, recurringPayments: nextPayments }, "Не удалось записать оплату. Проверьте свободное место и разрешение на хранение данных. Можно повторить попытку.", () => {
      if (localDate() === today) return true;
      showStorageError("Дата изменилась во время сохранения. Оплата не записана. Проверьте платёж и повторите попытку.");
      return false;
    });
    button.disabled = false;
    if (!saved) { refreshDay(); return; }
    expenses = nextExpenses;
    recurringPayments = nextPayments;
    $("storage-error").hidden = true;
    renderMonth();
    renderList();
    $("recurring-status").textContent = `Оплата записана: ${template.name} — ${money(template.amount)}.`;
    $("open-recurring").focus();
  }

  function closeRecurring() {
    const returnButton = $("edit-recurring-" + editingRecurringId);
    editingRecurringId = null;
    $("recurring-panel").hidden = true;
    $("open-recurring").setAttribute("aria-expanded", "false");
    $("recurring-form").reset();
    $("recurring-form-heading").textContent = "Добавить платёж";
    $("recurring-edit-help").hidden = true;
    ["name", "amount", "category", "day"].forEach((name) => fieldError($("recurring-" + name), "", "recurring-" + name + "-error"));
    if (returnButton) returnButton.setAttribute("aria-expanded", "false");
    (returnButton || $("open-recurring")).focus();
  }

  function editRecurring(id) {
    if (saving) return;
    const template = recurringTemplates.find((item) => item.id === id);
    if (!template) return;
    if (editingRecurringId === id) { $("recurring-name").focus(); return; }
    const editedTemplate = recurringTemplates.find((item) => item.id === editingRecurringId);
    const hasChanges = editedTemplate && ["name", "amount", "category", "day"].some((field) =>
      $("recurring-" + field).value !== (field === "amount" ? formatAmountInput(String(editedTemplate[field])) : String(editedTemplate[field])));
    if (hasChanges && !window.confirm("Отменить несохранённые изменения и открыть другой платёж? Нажмите «Отмена», чтобы остаться в форме и сохранить ввод.")) return;
    closeRecurring();
    editingRecurringId = id;
    $("recurring-panel").hidden = false;
    $("open-recurring").setAttribute("aria-expanded", "true");
    $("edit-recurring-" + id).setAttribute("aria-expanded", "true");
    $("recurring-form-heading").textContent = "Изменить платёж";
    renderRecurringEditHelp();
    $("recurring-edit-help").hidden = false;
    for (const field of ["name", "amount", "category", "day"]) $("recurring-" + field).value = String(template[field]);
    $("recurring-amount").value = formatAmountInput($("recurring-amount").value);
    $("recurring-status").textContent = "";
    $("recurring-name").focus();
  }

  function renderRecurringEditHelp(month = localDate().slice(0, 7)) {
    if (editingRecurringId === null) return;
    $("recurring-edit-help").textContent = recurringPayments.some((item) => item.templateId === editingRecurringId && item.month === month)
      ? "Этот месяц оплачен. Изменения действуют со следующего месяца."
      : "Изменения действуют для неоплаченного платежа и будущих месяцев.";
  }

  async function deleteRecurring(id) {
    if (saving) return;
    const template = recurringTemplates.find((item) => item.id === id);
    if (!template || !window.confirm(`Удалить шаблон «${template.name}»? Уже записанные траты останутся.`)) return;
    const nextTemplates = recurringTemplates.filter((item) => item.id !== id);
    const saved = await saveData({ categories, expenses, budgets, recurringTemplates: nextTemplates }, "Не удалось удалить шаблон. Прежние данные сохранены. Повторите попытку.");
    if (!saved) return;
    recurringTemplates = nextTemplates;
    $("storage-error").hidden = true;
    renderRecurring();
    if (editingRecurringId === id) closeRecurring();
    else $("open-recurring").focus();
    $("recurring-status").textContent = `Шаблон «${template.name}» удалён. Записанные траты сохранены.`;
  }

  $("open-recurring").addEventListener("click", () => {
    if (saving) return;
    if (editingRecurringId !== null) {
      const template = recurringTemplates.find((item) => item.id === editingRecurringId);
      const hasChanges = template && ["name", "amount", "category", "day"].some((field) =>
        $("recurring-" + field).value !== (field === "amount" ? formatAmountInput(String(template[field])) : String(template[field])));
      if (hasChanges && !window.confirm("Отменить несохранённые изменения и добавить новый платёж? Нажмите «Отмена», чтобы остаться в форме и сохранить ввод.")) return;
      closeRecurring();
    } else if (!$("recurring-panel").hidden) { closeRecurring(); return; }
    $("recurring-panel").hidden = false;
    $("open-recurring").setAttribute("aria-expanded", "true");
    $("recurring-status").textContent = "";
    $("recurring-name").focus();
  });
  $("cancel-recurring").addEventListener("click", () => { if (!saving) closeRecurring(); });
  $("recurring-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (saving) return;
    $("recurring-status").textContent = "";
    const name = $("recurring-name").value.trim();
    const amount = parseAmount($("recurring-amount").value);
    const category = $("recurring-category").value;
    const dayText = $("recurring-day").value.trim();
    const day = /^\d+$/.test(dayText) ? Number(dayText) : NaN;
    const errors = [
      ["name", name ? "" : "Введите название платежа."],
      ["amount", amount === null ? "Введите целую сумму больше нуля, например 5 000." : ""],
      ["category", categories.includes(category) ? "" : "Выберите категорию."],
      ["day", Number.isInteger(day) && day >= 1 && day <= 28 ? "" : "Введите целый день от 1 до 28."]
    ];
    errors.forEach(([name, message]) => fieldError($("recurring-" + name), message, "recurring-" + name + "-error"));
    const invalid = errors.find(([, message]) => message);
    if (invalid) { $("recurring-" + invalid[0]).focus(); return; }
    const editedId = editingRecurringId;
    const nextTemplates = editedId === null
      ? [...recurringTemplates, { id: crypto.randomUUID(), name, amount, category, day, startMonth: localDate().slice(0, 7) }]
      : recurringTemplates.map((item) => item.id === editedId ? { ...item, name, amount, category, day } : item);
    $("save-recurring").disabled = true;
    const saved = await saveData({ categories, expenses, budgets, recurringTemplates: nextTemplates }, "Не удалось сохранить платёж. Проверьте свободное место и разрешение на хранение данных. Поля формы сохранены.");
    $("save-recurring").disabled = false;
    if (!saved) return;
    recurringTemplates = nextTemplates;
    $("storage-error").hidden = true;
    renderRecurring();
    closeRecurring();
    $("recurring-status").textContent = editedId === null ? "Платёж сохранён." : "Шаблон изменён.";
  });

  function fieldError(input, message, errorId) {
    input.setAttribute("aria-invalid", message ? "true" : "false");
    $(errorId).textContent = message;
  }

  function renderBudgetSummary() {
    const month = localDate().slice(0, 7);
    const limits = budgets[month] || [];
    const total = limits.reduce((sum, item) => sum + item.limit, 0);
    const spent = expenses.filter((item) => item.date.slice(0, 7) === month).reduce((sum, item) => sum + item.amount, 0);
    $("budget-total").textContent = limits.length ? money(total) : "Бюджет не задан";
    $("month-total").textContent = money(spent);
    $("budget-remaining").textContent = limits.length ? money(total - spent) : "—";
    $("budget-warning").textContent = limits.length && spent > total ? `Перерасход месяца: ${money(spent - total)}` : "";
  }

  function renderBudgets() {
    const month = localDate().slice(0, 7);
    const container = $("budget-categories");
    if (budgetMonth !== month) {
      container.replaceChildren();
      budgetUpdates.clear();
    }
    budgetMonth = month;
    categories.forEach((name, index) => {
      if (budgetUpdates.has(name)) return;
      const editor = document.createElement("form");
      editor.className = "budget-category min-w-0 border-t border-outline-variant pt-4";
      editor.noValidate = true;
      const top = document.createElement("div");
      top.className = "budget-category-heading flex min-h-12 flex-wrap items-start justify-between gap-2";
      const edit = document.createElement("button");
      edit.className = "min-h-12 min-w-11 max-w-full cursor-pointer rounded-xl border px-2 py-2 align-middle font-sans font-semibold [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-wait disabled:border-outline-variant disabled:bg-surface-container disabled:text-on-surface-variant text-label border-outline bg-surface-container-lowest text-on-surface-variant enabled:hover:bg-surface-container enabled:active:bg-primary-container shrink-0";
      edit.type = "button";
      edit.textContent = "Изменить";
      edit.setAttribute("aria-label", `Изменить лимит: ${name}`);
      edit.setAttribute("aria-expanded", "false");
      edit.setAttribute("aria-controls", `budget-editor-${index}`);
      const fields = document.createElement("div");
      fields.id = `budget-editor-${index}`;
      fields.className = "budget-editor mt-4";
      fields.hidden = true;
      function closeEditor() {
        fields.hidden = true;
        edit.setAttribute("aria-expanded", "false");
        edit.focus();
      }
      edit.addEventListener("click", () => {
        if (!fields.hidden) {
          update();
          fieldError(input, "", error.id);
          closeEditor();
          return;
        }
        fields.hidden = false;
        edit.setAttribute("aria-expanded", "true");
        status.textContent = "";
        input.focus();
      });
      const heading = document.createElement("h3");
      heading.className = "m-0 min-w-0 flex-1 basis-24 text-body font-semibold [overflow-wrap:anywhere]";
      heading.id = `budget-category-${index}`;
      heading.textContent = name;
      editor.setAttribute("aria-labelledby", heading.id);
      const saved = document.createElement("p");
      saved.className = "budget-limit mb-0 mt-2 text-label [overflow-wrap:anywhere]";
      const spent = document.createElement("p");
      spent.className = "budget-limit mb-0 mt-2 text-label [overflow-wrap:anywhere]";
      const remaining = document.createElement("p");
      remaining.className = "budget-limit mb-0 mt-2 text-label [overflow-wrap:anywhere]";
      remaining.setAttribute("aria-live", "polite");
      const warning = document.createElement("p");
      warning.className = "budget-limit error mb-0 mt-2 text-label [overflow-wrap:anywhere] leading-relaxed text-error empty:hidden";
      warning.setAttribute("role", "status");
      const label = document.createElement("label");
      label.className = "mb-2 block text-label font-semibold";
      const input = document.createElement("input");
      input.className = "block min-h-12 w-full min-w-0 rounded-sm border border-outline bg-surface px-4 py-2 font-sans text-body text-on-surface placeholder:text-on-surface-variant focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary aria-invalid:border-error max-w-[320px]";
      input.id = `budget-limit-${index}`;
      input.type = "text";
      input.inputMode = "numeric";
      maskAmount(input);
      input.placeholder = "Например, 15 000";
      label.htmlFor = input.id;
      label.textContent = "Лимит, ₸";
      const error = document.createElement("p");
      error.id = `budget-error-${index}`;
      error.className = "error mb-0 mt-2 text-label leading-relaxed text-error empty:hidden";
      error.setAttribute("aria-live", "polite");
      input.setAttribute("aria-describedby", error.id);
      const actions = document.createElement("div");
      actions.className = "budget-actions mt-4 flex flex-wrap gap-2";
      const save = document.createElement("button");
      save.className = "min-h-12 min-w-11 max-w-full cursor-pointer rounded-xl border px-4 py-2 align-middle font-sans font-semibold [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-wait disabled:border-outline-variant disabled:bg-surface-container disabled:text-on-surface-variant text-label border-outline bg-surface-container-lowest text-on-surface-variant enabled:hover:bg-surface-container enabled:active:bg-primary-container";
      save.type = "submit";
      save.textContent = "Сохранить лимит";
      const remove = document.createElement("button");
      remove.className = "min-h-12 min-w-11 max-w-full cursor-pointer rounded-xl border px-4 py-2 align-middle font-sans font-semibold [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-wait disabled:border-outline-variant disabled:bg-surface-container disabled:text-on-surface-variant text-label border-outline bg-surface-container-lowest text-on-surface-variant enabled:hover:bg-surface-container enabled:active:bg-primary-container";
      remove.type = "button";
      remove.textContent = "Убрать лимит";
      const cancel = document.createElement("button");
      cancel.className = "min-h-12 min-w-11 max-w-full cursor-pointer rounded-xl border px-4 py-2 align-middle font-sans font-semibold [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-wait disabled:border-outline-variant disabled:bg-surface-container disabled:text-on-surface-variant text-label border-outline bg-surface-container-lowest text-on-surface-variant enabled:hover:bg-surface-container enabled:active:bg-primary-container";
      cancel.type = "button";
      cancel.textContent = "Отмена";
      cancel.addEventListener("click", () => {
        update();
        fieldError(input, "", error.id);
        closeEditor();
      });
      const status = document.createElement("p");
      status.className = "status mb-0 text-label text-primary empty:hidden";
      status.setAttribute("role", "status");
      function updateTotals() {
        const entry = (budgets[month] || []).find((item) => item.category === name);
        const total = expenses.filter((item) => item.category === name && item.date.slice(0, 7) === month).reduce((sum, item) => sum + item.amount, 0);
        spent.textContent = `Потрачено: ${money(total)}`;
        remaining.textContent = `Осталось: ${entry ? money(entry.limit - total) : "—"}`;
        warning.textContent = entry && total > entry.limit ? `Перерасход: ${money(total - entry.limit)}` : "";
      }
      budgetUpdates.set(name, updateTotals);
      function update() {
        const entry = (budgets[month] || []).find((item) => item.category === name);
        saved.textContent = entry ? `Лимит: ${money(entry.limit)}` : "Лимит не задан";
        input.value = entry ? formatAmountInput(String(entry.limit)) : "";
        remove.hidden = !entry;
        updateTotals();
      }
      async function changeLimit(removing) {
        status.textContent = "";
        if (month !== localDate().slice(0, 7)) {
          refreshDay();
          $("budget-categories").querySelector("button")?.focus();
          return;
        }
        const value = removing ? null : parseAmount(input.value, true);
        const next = (budgets[month] || []).filter((item) => item.category !== name);
        let message = !removing && value === null ? "Введите целую сумму от нуля, например 15 000." : "";
        if (!message && !removing) {
          next.push({ category: name, limit: value });
          if (!Number.isSafeInteger(next.reduce((sum, item) => sum + item.limit, 0))) message = "Общая сумма лимитов слишком велика для точного подсчёта.";
        }
        fieldError(input, message, error.id);
        if (message) { input.focus(); return; }
        const nextBudgets = { ...budgets, [month]: next };
        const saved = await saveData({ categories, expenses, budgets: nextBudgets }, "Не удалось сохранить лимит. Проверьте свободное место и разрешение на хранение данных. Введённое значение сохранено в поле.");
        if (!saved) return;
        budgets = nextBudgets;
        $("storage-error").hidden = true;
        update();
        renderBudgetSummary();
        status.textContent = removing ? "Лимит убран." : "Лимит сохранён.";
        closeEditor();
      }
      editor.addEventListener("submit", (event) => { event.preventDefault(); changeLimit(false); });
      remove.addEventListener("click", () => changeLimit(true));
      actions.append(save, remove, cancel);
      top.append(heading, edit);
      fields.append(label, input, error, actions);
      editor.append(top, saved, spent, remaining, warning, fields, status);
      update();
      container.append(editor);
    });
    updateBudgetVisibility();
  }

  function updateBudgetVisibility() {
    [...$("budget-categories").children].forEach((row, index) => { row.hidden = index >= 3 && !allBudgetCategories; });
    const more = $("more-categories");
    more.hidden = categories.length <= 3;
    more.textContent = allBudgetCategories ? "Свернуть" : `Ещё ${categories.length - 3}`;
    more.setAttribute("aria-expanded", String(allBudgetCategories));
  }

  function renderCategoryFilters() {
    const container = $("category-filters");
    container.replaceChildren();
    [null, ...categories].forEach((name) => {
      const button = document.createElement("button");
      button.className = "min-h-12 min-w-11 max-w-full cursor-pointer rounded-xl border px-4 py-2 align-middle font-sans font-semibold [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-wait disabled:border-outline-variant disabled:bg-surface-container disabled:text-on-surface-variant text-label border-outline bg-surface-container-lowest text-on-surface-variant enabled:hover:bg-surface-container enabled:active:bg-primary-container aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-on-primary enabled:aria-pressed:hover:border-primary-hover enabled:aria-pressed:hover:bg-primary-hover enabled:aria-pressed:active:bg-on-primary-container truncate";
      button.type = "button";
      button.textContent = name === null ? "Все" : categoryKey(name) === "все" ? `Категория «${name}»` : name;
      button.title = button.textContent;
      button.setAttribute("aria-pressed", String(name === activeCategory));
      button.addEventListener("click", () => {
        activeCategory = name;
        [...container.children].forEach((item) => item.setAttribute("aria-pressed", String(item === button)));
        showSelectedCategoryName();
        renderList();
      });
      container.append(button);
    });
    showSelectedCategoryName();
  }

  function showSelectedCategoryName() {
    const button = $("category-filters").querySelector('[aria-pressed="true"]');
    const fullName = $("selected-category-name");
    const truncated = activeCategory !== null && button && button.scrollWidth > button.clientWidth;
    fullName.hidden = !truncated;
    fullName.textContent = truncated ? `Категория: ${activeCategory}` : "";
  }

  // Закрывает форму траты, очищает ошибки и возвращает фокус к кнопке открытия.
  function closeExpense(resetFields = true) {
    $("expense-panel").hidden = true;
    $("open-expense").setAttribute("aria-expanded", "false");
    if (resetFields) {
      form.reset();
      date.value = localDate();
    }
    $("new-category-field").hidden = true;
    [[amount, "amount-error"], [category, "category-error"], [date, "date-error"], [comment, "comment-error"]].forEach(([input, id]) => fieldError(input, "", id));
    expenseErrorFields.clear();
    newCategory.setAttribute("aria-invalid", "false");
    $("open-expense").focus();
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
    $("period-label").textContent = invalid ? "Проверьте даты" : !from.value && !to.value ? "Все даты" : `${from.value ? from.value.split("-").reverse().join(".") : "начала"} — ${to.value ? to.value.split("-").reverse().join(".") : "без конца"}`;
    const visible = invalid ? [] : expenses.map((item, index) => ({ ...item, index })).filter((item) => (activeCategory === null || item.category === activeCategory) && (!from.value || item.date >= from.value) && (!to.value || item.date <= to.value)).sort((a, b) => b.date.localeCompare(a.date) || b.index - a.index);
    $("period-total").textContent = invalid ? "—" : money(visible.reduce((sum, item) => sum + item.amount, 0));
    $("expense-count").textContent = `Записей: ${visible.length}`;
    $("empty-state").hidden = visible.length > 0 || Boolean(invalid);
    $("empty-state").textContent = expenses.length === 0 ? "Пока нет трат" : "Нет трат по выбранным фильтрам";
    const list = $("expense-list");
    list.replaceChildren();
    for (const item of visible) {
      const row = document.createElement("li");
      row.className = "expense grid grid-cols-2 gap-x-4 gap-y-2 border-b border-outline-variant py-4 last:border-b-0 last:pb-0";
      const categoryText = document.createElement("span");
      categoryText.className = "expense-category text-body font-semibold [overflow-wrap:anywhere]";
      categoryText.textContent = item.category;
      const amountText = document.createElement("span");
      amountText.className = "expense-amount max-w-full text-right text-body font-semibold [overflow-wrap:anywhere]";
      amountText.textContent = money(item.amount);
      const dateText = document.createElement("time");
      dateText.className = "expense-date text-label text-on-surface-variant";
      dateText.dateTime = item.date;
      dateText.textContent = item.date.split("-").reverse().join(".");
      row.append(categoryText, amountText, dateText);
      if (item.comment) {
        const note = document.createElement("span");
        note.className = "expense-comment col-span-full mt-0 whitespace-pre-wrap text-body text-on-surface-variant [overflow-wrap:anywhere]";
        note.textContent = item.comment;
        row.append(note);
      }
      list.append(row);
    }
  }

  function renderReport(today) {
    const monthlyExpenses = expenses.filter((item) => item.date.slice(0, 7) === today.slice(0, 7));
    $("report-month").textContent = $("month-name").textContent;
    const currentTotal = monthlyExpenses.reduce((sum, item) => sum + item.amount, 0);
    $("report-total").textContent = money(currentTotal);
    const previousDate = new Date(`${today.slice(0, 7)}-01T12:00:00`);
    previousDate.setMonth(previousDate.getMonth() - 1);
    const previousMonth = localDate(previousDate).slice(0, 7);
    const previousExpenses = expenses.filter((item) => item.date.slice(0, 7) === previousMonth);
    const previousTotal = previousExpenses.reduce((sum, item) => sum + item.amount, 0);
    const previousName = new Intl.DateTimeFormat("ru", { month: "long", year: "numeric" }).format(previousDate);
    $("report-previous").textContent = `Прошлый месяц: ${previousName}${previousExpenses.length ? ` — ${money(previousTotal)}` : ""}`;
    const difference = currentTotal - previousTotal;
    $("report-difference").textContent = !previousExpenses.length
      ? "В прошлом месяце нет трат для сравнения"
      : difference > 0 ? `Больше на ${money(difference)}`
      : difference < 0 ? `Меньше на ${money(-difference)}` : "Столько же";
    const totals = new Map();
    monthlyExpenses.forEach((item) => totals.set(item.category, (totals.get(item.category) || 0) + item.amount));
    const leading = [...totals].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ru")).slice(0, 3);
    const list = $("report-categories");
    list.replaceChildren();
    list.hidden = leading.length === 0;
    $("report-empty").hidden = leading.length > 0;
    leading.forEach(([name, total]) => {
      const row = document.createElement("li");
      const content = document.createElement("div");
      content.className = "report-category flex flex-wrap justify-between gap-x-4 gap-y-2 [&>span]:min-w-0 [&>strong]:[overflow-wrap:anywhere]";
      const label = document.createElement("span");
      label.textContent = name;
      const value = document.createElement("strong");
      value.textContent = money(total);
      content.append(label, value);
      row.append(content);
      list.append(row);
    });
    const nextReportText = [
      `Отчёт за месяц: ${$("report-month").textContent}`,
      `Итог: ${money(currentTotal)}`,
      ...(leading.length
        ? ["Самые затратные категории:", ...leading.map(([name, total], index) => `${index + 1}. ${name} — ${money(total)}`)]
        : ["В этом месяце пока нет трат"]),
      $("report-previous").textContent,
      $("report-difference").textContent,
      "Сравнение с полным прошлым месяцем."
    ].join("\n");
    if (nextReportText !== reportText) $("copy-report-status").textContent = "";
    reportText = nextReportText;
    $("report-copy-text").value = reportText;
  }

  async function copyReport() {
    const button = $("copy-report");
    if (button.disabled) return;
    refreshDay();
    const text = reportText;
    button.disabled = true;
    $("copy-report-status").textContent = "";
    $("report-copy-fallback").hidden = true;
    try {
      await navigator.clipboard.writeText(text);
      $("copy-report-status").textContent = text === reportText
        ? "Отчёт скопирован"
        : "Отчёт изменился. Скопируйте его ещё раз.";
    } catch {
      $("copy-report-status").textContent = "Не удалось скопировать автоматически. Скопируйте текст вручную.";
      $("report-copy-text").value = reportText;
      $("report-copy-fallback").hidden = false;
      $("report-copy-text").focus();
      $("report-copy-text").select();
    } finally {
      button.disabled = false;
    }
  }

  function renderMonth() {
    const today = localDate();
    const dayChanged = currentDay !== today;
    currentDay = today;
    renderRecurring(today);
    $("month-name").textContent = new Intl.DateTimeFormat("ru", { month: "long", year: "numeric" }).format(new Date(`${today}T12:00:00`));
    $("month-total").textContent = money(expenses.filter((item) => item.date.slice(0, 7) === today.slice(0, 7)).reduce((sum, item) => sum + item.amount, 0));
    renderReport(today);
    if (budgetMonth !== today.slice(0, 7)) renderBudgets();
    else budgetUpdates.forEach((update) => update());
    renderBudgetSummary();
    if (dayChanged && activePeriod !== "custom") setPeriod(activePeriod);
  }

  category.addEventListener("change", () => {
    const isNew = category.value === NEW_CATEGORY;
    $("new-category-field").hidden = !isNew;
    fieldError(category, "", "category-error");
    newCategory.setAttribute("aria-invalid", "false");
    if (isNew) newCategory.focus();
  });

  // Обновляет только подсказку редактируемого поля, в котором уже была ошибка.
  function updateExpenseField(event) {
    const input = event.currentTarget;
    if (!expenseErrorFields.has(input)) return;
    if (input === amount) {
      fieldError(amount, validateExpenseAmount(amount.value), "amount-error");
    } else if (input === comment) {
      fieldError(comment, validateExpenseComment(comment.value), "comment-error");
    }
  }

  [amount, comment].forEach((input) => {
    input.addEventListener("input", updateExpenseField);
    input.addEventListener("compositionend", updateExpenseField);
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    $("save-status").textContent = "";
    const value = parseAmount(amount.value);
    const amountMessage = validateExpenseAmount(amount.value);
    const commentMessage = validateExpenseComment(comment.value);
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
    fieldError(comment, commentMessage, "comment-error");
    if (amountMessage) expenseErrorFields.add(amount);
    if (commentMessage) expenseErrorFields.add(comment);
    if (amountMessage || categoryMessage || dateMessage || commentMessage) {
      (amountMessage ? amount : categoryMessage ? (isNew ? newCategory : category) : dateMessage ? date : comment).focus();
      return;
    }
    const nextCategories = isNew && !existing ? [...categories, selected] : [...categories];
    const nextExpenses = [...expenses, { amount: value, category: selected, date: date.value, comment: comment.value.trim() }];
    const saved = await saveData({ categories: nextCategories, expenses: nextExpenses, budgets }, "Не удалось сохранить трату. Проверьте свободное место и разрешение на хранение данных. Поля формы сохранены.");
    if (!saved) return;
    categories = nextCategories;
    expenses = nextExpenses;
    if (isNew && !existing) { renderBudgets(); renderCategoryFilters(); }
    $("storage-error").hidden = true;
    renderCategories(selected);
    $("new-category-field").hidden = true;
    newCategory.value = "";
    amount.value = "";
    comment.value = "";
    renderMonth();
    renderList();
    $("save-status").textContent = "Трата сохранена.";
    closeExpense(false);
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
  }

  $("open-expense").addEventListener("click", () => {
    if (!$("expense-panel").hidden) { closeExpense(); return; }
    $("expense-panel").hidden = false;
    $("open-expense").setAttribute("aria-expanded", "true");
    $("save-status").textContent = "";
    amount.focus();
  });
  $("cancel-expense").addEventListener("click", closeExpense);
  $("toggle-period").addEventListener("click", () => {
    const panel = $("period-panel");
    panel.hidden = !panel.hidden;
    $("toggle-period").setAttribute("aria-expanded", String(!panel.hidden));
  });
  $("toggle-budget").addEventListener("click", () => {
    const button = $("toggle-budget");
    button.setAttribute("aria-expanded", String(button.getAttribute("aria-expanded") !== "true"));
  });
  $("more-categories").addEventListener("click", () => {
    allBudgetCategories = !allBudgetCategories;
    updateBudgetVisibility();
  });

  // Проверяет обязательное имя, его длину и допустимые символы.
  function validateFeedbackName(value) {
    if (value === "") return "Введите имя";
    if (value.length > 100) return "Имя не должно быть длиннее 100 символов";
    if (!/^[\p{L} -]+$/u.test(value) || !/\p{L}/u.test(value)) {
      return "Используйте в имени только буквы, пробелы и дефис";
    }
    return "";
  }

  // Проверяет обязательный адрес Email, его длину и строение.
  function validateFeedbackEmail(value) {
    if (value === "") return "Введите Email";
    if (value.length > 254) return "Email не должен быть длиннее 254 символов";
    if (/\s/u.test(value)) return "Введите Email без пробелов";
    const parts = value.split("@");
    if (parts.length !== 2 || parts[0] === "" || parts[1] === "") {
      return "Введите Email в формате name@example.com";
    }
    const domainParts = parts[1].split(".");
    if (domainParts.length < 2 || domainParts.some((part) => part === "")) {
      return "Введите Email в формате name@example.com";
    }
    return "";
  }

  // Проверяет символы телефона, количество цифр и начальную семёрку.
  function validateFeedbackPhone(value) {
    if (value === "") return "Введите телефон";
    if (!/^\+?[0-9 ()-]*$/.test(value)) return "Введите телефон цифрами, без букв и лишних знаков";
    const digits = value.replace(/\D/g, "");
    if (digits.length > 11) return "Введите не больше 11 цифр телефона";
    if (digits.length > 0 && !digits.startsWith("7")) return "Начните номер с 7";
    if (digits.length !== 11) return "Введите телефон полностью: +7 (xxx) xxx xx xx";
    return "";
  }

  // Добавляет маску только к допустимой последовательности цифр телефона.
  function formatFeedbackPhone(value) {
    const trimmed = value.trim();
    if (!/^\+?[0-9 ()-]*$/.test(trimmed)) return value;
    const digits = trimmed.replace(/\D/g, "");
    if (digits === "") return value;
    if (!digits.startsWith("7") || digits.length > 11) return value;
    let formatted = "+7";
    if (digits.length > 1) formatted += " (" + digits.slice(1, 4);
    if (digits.length > 4) formatted += ") " + digits.slice(4, 7);
    if (digits.length > 7) formatted += " " + digits.slice(7, 9);
    if (digits.length > 9) formatted += " " + digits.slice(9, 11);
    return formatted;
  }

  // Находит положение курсора по числу предшествующих цифр телефона.
  function feedbackPhoneCursor(value, digitCount) {
    if (digitCount === 0) return value.startsWith("+") ? 1 : 0;
    let seen = 0;
    for (let index = 0; index < value.length; index++) {
      if (/[0-9]/.test(value[index])) seen++;
      if (seen === digitCount) return index + 1;
    }
    return value.length;
  }

  // Обновляет маску после ввода и сохраняет курсор возле изменённой цифры.
  function updateFeedbackPhoneMask(event) {
    if (event.isComposing) return;
    const input = event.currentTarget;
    const original = input.value;
    const formatted = formatFeedbackPhone(original);
    if (original === formatted) return;
    const startDigits = original.slice(0, input.selectionStart).replace(/\D/g, "").length;
    const endDigits = original.slice(0, input.selectionEnd).replace(/\D/g, "").length;
    const direction = input.selectionDirection;
    input.value = formatted;
    input.setSelectionRange(feedbackPhoneCursor(formatted, startDigits), feedbackPhoneCursor(formatted, endDigits), direction);
  }

  // Направляет удаление через разделители маски на соседнюю цифру.
  function prepareFeedbackPhoneDeletion(event) {
    const input = event.currentTarget;
    if (event.isComposing || input.selectionStart !== input.selectionEnd) return;
    const value = input.value;
    if (value === "" || value !== formatFeedbackPhone(value) || !/^\+7[0-9 ()]*$/.test(value)) return;
    const cursor = input.selectionStart;
    if (event.inputType === "deleteContentBackward" && cursor > 0 && !/[0-9]/.test(value[cursor - 1])) {
      let index = cursor - 1;
      while (index >= 0 && !/[0-9]/.test(value[index])) index--;
      if (index >= 0) input.setSelectionRange(index, index + 1);
    } else if (event.inputType === "deleteContentForward" && cursor < value.length && !/[0-9]/.test(value[cursor])) {
      let index = cursor;
      while (index < value.length && !/[0-9]/.test(value[index])) index++;
      if (index < value.length) input.setSelectionRange(index, index + 1);
    }
  }

  $("feedback-phone").addEventListener("beforeinput", prepareFeedbackPhoneDeletion);
  $("feedback-phone").addEventListener("input", updateFeedbackPhoneMask);
  $("feedback-phone").addEventListener("compositionend", updateFeedbackPhoneMask);

  // Проверяет обязательность и длину сообщения, запрещает текст только из цифр.
  function validateFeedbackMessage(value) {
    if (value === "") return "Введите сообщение";
    if (value.length > 300) return "Сообщение не должно быть длиннее 300 символов";
    if (/^[0-9]+$/.test(value)) return "Сообщение не должно состоять только из цифр";
    return "";
  }

  const feedbackChecks = [
    [$("feedback-name"), validateFeedbackName],
    [$("feedback-email"), validateFeedbackEmail],
    [$("feedback-phone"), validateFeedbackPhone],
    [$("feedback-message"), validateFeedbackMessage]
  ];
  let feedbackValidationStarted = false;

  // Обновляет ошибку редактируемого поля и убирает прежнюю благодарность.
  function updateFeedbackField(event) {
    $("feedback-status").textContent = "";
    if (event.isComposing || !feedbackValidationStarted) return;
    const [input, validate] = feedbackChecks.find(([field]) => field === event.currentTarget);
    fieldError(input, validate(input.value.trim()), input.id + "-error");
  }

  feedbackChecks.forEach(([input]) => {
    input.addEventListener("input", updateFeedbackField);
    input.addEventListener("compositionend", updateFeedbackField);
  });

  // Проверяет все поля и подтверждает обратную связь только без ошибок.
  $("feedback-form").addEventListener("submit", (event) => {
    event.preventDefault();
    $("feedback-status").textContent = "";
    feedbackValidationStarted = true;
    const invalidFields = feedbackChecks.filter(([input, validate]) => {
      const message = validate(input.value.trim());
      fieldError(input, message, input.id + "-error");
      return message !== "";
    });
    if (invalidFields.length > 0) {
      invalidFields[0][0].focus();
    } else {
      $("feedback-status").textContent = "Спасибо, сообщение получено";
      $("feedback-form").reset();
      feedbackValidationStarted = false;
    }
  });

  $("copy-report").addEventListener("click", copyReport);
  $("toggle-report").addEventListener("click", toggleReport);
  $("next-tip").addEventListener("click", showNextTip);

  showGreeting();
  load();
  date.value = localDate();
  renderCategories();
  renderCategoryFilters();
  renderMonth();
  renderList();
  window.addEventListener("focus", refreshDay);
  window.addEventListener("resize", showSelectedCategoryName);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshDay(); });
  setInterval(refreshDay, 30000);
})();
