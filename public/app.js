/* Same-origin frontend: session cookies stay HTTP-only; API enforces every role. */
(() => {
  const $ = (id) => document.getElementById(id);
  let currentUser;
  let currentPage = "dashboard";
  let viewGeneration = 0;
  let customers = [];
  let services = [];
  let technicians = [];
  let currentJobStatusFilter = "all";
  let currentJobsSort = "priority";
  let currentDashboardFilter = "all";
  let currentDashboardSort = "priority";
  let loadedJobs = [];
  let editingJobId = null;
  let editingCustomerId = null;
  let returnToJobAfterCustomer = false;
  let jobDetailGeneration = 0;

  const US_STATES = [
    ["AL", "Alabama"], ["AK", "Alaska"], ["AZ", "Arizona"], ["AR", "Arkansas"],
    ["CA", "California"], ["CO", "Colorado"], ["CT", "Connecticut"], ["DE", "Delaware"],
    ["DC", "District of Columbia"], ["FL", "Florida"], ["GA", "Georgia"], ["HI", "Hawaii"],
    ["ID", "Idaho"], ["IL", "Illinois"], ["IN", "Indiana"], ["IA", "Iowa"],
    ["KS", "Kansas"], ["KY", "Kentucky"], ["LA", "Louisiana"], ["ME", "Maine"],
    ["MD", "Maryland"], ["MA", "Massachusetts"], ["MI", "Michigan"], ["MN", "Minnesota"],
    ["MS", "Mississippi"], ["MO", "Missouri"], ["MT", "Montana"], ["NE", "Nebraska"],
    ["NV", "Nevada"], ["NH", "New Hampshire"], ["NJ", "New Jersey"], ["NM", "New Mexico"],
    ["NY", "New York"], ["NC", "North Carolina"], ["ND", "North Dakota"], ["OH", "Ohio"],
    ["OK", "Oklahoma"], ["OR", "Oregon"], ["PA", "Pennsylvania"], ["RI", "Rhode Island"],
    ["SC", "South Carolina"], ["SD", "South Dakota"], ["TN", "Tennessee"], ["TX", "Texas"],
    ["UT", "Utah"], ["VT", "Vermont"], ["VA", "Virginia"], ["WA", "Washington"],
    ["WV", "West Virginia"], ["WI", "Wisconsin"], ["WY", "Wyoming"],
  ];
  const COMMON_CITIES = [
    "Atlanta", "Austin", "Baltimore", "Boston", "Charlotte", "Chicago",
    "Columbus", "Dallas", "Denver", "Detroit", "Houston", "Indianapolis",
    "Jacksonville", "Kansas City", "Las Vegas", "Los Angeles", "Miami",
    "Milwaukee", "Minneapolis", "Nashville", "New Orleans", "New York",
    "Oklahoma City", "Orlando", "Philadelphia", "Phoenix", "Pittsburgh",
    "Portland", "Raleigh", "Sacramento", "San Antonio", "San Diego",
    "San Francisco", "San Jose", "Seattle", "Springfield", "St. Louis",
    "Tampa", "Tucson", "Washington",
  ];

  function populateAddressDatalists() {
    const stateList = $("state-suggestions");
    stateList.replaceChildren(
      ...US_STATES.map(([abbr, name]) => new Option(name, abbr)),
    );
    refreshCitySuggestions();
  }

  function refreshCitySuggestions() {
    const citySet = new Set(COMMON_CITIES);
    customers.forEach((c) => {
      if (c.city && c.city.trim()) citySet.add(c.city.trim());
    });
    const sorted = Array.from(citySet).sort((a, b) => a.localeCompare(b));
    $("city-suggestions").replaceChildren(...sorted.map((c) => new Option(c, c)));
  }

  function mapsSearchUrl(address) {
    return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(address);
  }

  function createMapLink(address, text = "View on Google Maps →") {
    const link = document.createElement("a");
    link.href = mapsSearchUrl(address);
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = text;
    link.className = "map-link";
    return link;
  }

  function updateMapPreview(linkEl, parts) {
    const street = (parts[0] || "").trim();
    const full = parts.map((p) => (p || "").trim()).filter(Boolean).join(", ");
    if (!street) {
      linkEl.hidden = true;
      linkEl.removeAttribute("href");
      return;
    }
    linkEl.href = mapsSearchUrl(full);
    linkEl.hidden = false;
  }

  function formatPhoneNumber(raw) {
    const digits = raw.replace(/\D/g, "");
    if (!digits) return "";
    if (digits.length === 11 && digits.startsWith("1")) {
      const rest = digits.slice(1);
      return `1 (${rest.slice(0, 3)}) ${rest.slice(3, 6)}-${rest.slice(6)}`;
    }
    if (digits.length <= 3) return digits;
    if (digits.length <= 6) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
    if (digits.length <= 10) {
      return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
    }
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6, 10)} ${digits.slice(10)}`;
  }

  function populateTimeSelects(
    hourSelect,
    minuteSelect,
    ampmSelect,
    currentDate = null,
    allowEmpty = false,
  ) {
    hourSelect.replaceChildren();
    if (allowEmpty) hourSelect.add(new Option("--", ""));
    for (let h = 1; h <= 12; h++) {
      hourSelect.add(new Option(String(h), String(h)));
    }
    const baseMinutes = [];
    for (let m = 0; m < 60; m += 5) {
      baseMinutes.push(String(m).padStart(2, "0"));
    }
    if (currentDate && Number.isFinite(currentDate.getTime())) {
      const exactMin = String(currentDate.getMinutes()).padStart(2, "0");
      if (!baseMinutes.includes(exactMin)) {
        baseMinutes.push(exactMin);
        baseMinutes.sort((a, b) => Number(a) - Number(b));
      }
    }
    minuteSelect.replaceChildren();
    if (allowEmpty) minuteSelect.add(new Option("--", ""));
    baseMinutes.forEach((m) => minuteSelect.add(new Option(m, m)));
    if (!ampmSelect.options.length) {
      ampmSelect.add(new Option("AM", "AM"));
      ampmSelect.add(new Option("PM", "PM"));
    }

    if (currentDate && Number.isFinite(currentDate.getTime())) {
      const h24 = currentDate.getHours();
      const ampm = h24 >= 12 ? "PM" : "AM";
      const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
      hourSelect.value = String(h12);
      minuteSelect.value = String(currentDate.getMinutes()).padStart(2, "0");
      ampmSelect.value = ampm;
    } else if (allowEmpty) {
      hourSelect.value = "";
      minuteSelect.value = "";
      ampmSelect.value = "AM";
    } else {
      hourSelect.value = "9";
      minuteSelect.value = "00";
      ampmSelect.value = "AM";
    }
  }

  function readTime24(hourSelect, minuteSelect, ampmSelect) {
    const h12 = Number(hourSelect.value);
    const min = minuteSelect.value;
    const ampm = ampmSelect.value;
    if (!Number.isInteger(h12) || h12 < 1 || h12 > 12 || !/^\d{2}$/.test(min)) {
      return "";
    }
    let h24 = h12 % 12;
    if (ampm === "PM") h24 += 12;
    return String(h24).padStart(2, "0") + ":" + min;
  }

  function draftStorageKey() {
    return currentUser ? "crewlink_job_draft_" + currentUser.user_id : null;
  }

  function loadJobDraft() {
    const key = draftStorageKey();
    if (!key) return null;
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
      return null;
    }
  }

  function clearJobDraft() {
    const key = draftStorageKey();
    if (key) {
      try {
        window.localStorage.removeItem(key);
      } catch {
        // Ignore storage restrictions.
      }
    }
    $("job-draft-banner").hidden = true;
  }

  function saveJobDraftFromForm() {
    if (editingJobId !== null || $("job-editor").hidden || !currentUser) return;
    const key = draftStorageKey();
    if (!key) return;
    const technician_ids = Array.from(
      $("job-assign-list").querySelectorAll("input[type='checkbox']:checked"),
    ).map((cb) => Number(cb.value));
    const draft = {
      customer_id: $("job-customer").value,
      service_id: $("job-service").value,
      title: $("job-title").value,
      description: $("job-description").value,
      date: $("job-date").value,
      hour: $("job-hour").value,
      minute: $("job-minute").value,
      ampm: $("job-ampm").value,
      service_street: $("job-service_street").value,
      service_city: $("job-service_city").value,
      service_state: $("job-service_state").value,
      service_zip_code: $("job-service_zip_code").value,
      instructions: $("job-instructions").value,
      technician_ids,
    };
    const hasContent = Boolean(
      draft.customer_id ||
        draft.service_id ||
        draft.title.trim() ||
        draft.description.trim() ||
        draft.date ||
        draft.service_street.trim() ||
        draft.service_city.trim() ||
        draft.service_state.trim() ||
        draft.service_zip_code.trim() ||
        draft.instructions.trim() ||
        technician_ids.length,
    );
    try {
      if (hasContent) {
        window.localStorage.setItem(key, JSON.stringify(draft));
      } else {
        window.localStorage.removeItem(key);
      }
    } catch {
      // Ignore storage restrictions.
    }
  }

  function updateDraftBanner() {
    const isOwner = currentUser?.role === "owner";
    if (!isOwner || !["jobs", "dashboard"].includes(currentPage) || !$("job-editor").hidden) {
      $("job-draft-banner").hidden = true;
      return;
    }
    const draft = loadJobDraft();
    if (!draft) {
      $("job-draft-banner").hidden = true;
      return;
    }
    const label = draft.title && draft.title.trim() ? ` ("${draft.title.trim()}")` : "";
    $("job-draft-text").textContent =
      `You have an unfinished job draft${label}. Would you like to resume creating it?`;
    $("start-blank-draft").hidden = true;
    $("job-draft-banner").hidden = false;
  }

  function setupAddressAutocomplete({
    streetInput,
    cityInput,
    stateInput,
    zipInput,
    listEl,
    onFill,
  }) {
    let timerId = null;
    let requestCounter = 0;
    let currentItems = [];
    let activeIndex = -1;

    function hideList() {
      listEl.hidden = true;
      listEl.replaceChildren();
      currentItems = [];
      activeIndex = -1;
    }

    function updateActiveOption() {
      const options = listEl.querySelectorAll(".address-option");
      options.forEach((opt, idx) => {
        const isActive = idx === activeIndex;
        opt.classList.toggle("active", isActive);
        opt.setAttribute("aria-selected", String(isActive));
      });
    }

    function applySuggestion(item) {
      if (item.street) streetInput.value = item.street;
      if (item.city) cityInput.value = item.city;
      if (item.state) stateInput.value = item.state;
      if (item.zip_code) zipInput.value = item.zip_code;
      hideList();
      if (onFill) onFill();
    }

    function localCustomerMatches(query) {
      const q = query.toLowerCase();
      const seen = new Set();
      const matches = [];
      for (const c of customers) {
        const label = [c.street, c.city, c.state, c.zip_code].filter(Boolean).join(", ");
        if (!label || seen.has(label.toLowerCase())) continue;
        if (label.toLowerCase().includes(q)) {
          seen.add(label.toLowerCase());
          matches.push({
            label,
            street: c.street,
            city: c.city,
            state: c.state,
            zip_code: c.zip_code,
          });
        }
      }
      return matches.slice(0, 3);
    }

    function renderSuggestions(items) {
      if (!items.length) {
        hideList();
        return;
      }
      currentItems = items;
      activeIndex = -1;
      listEl.replaceChildren();
      items.forEach((item) => {
        const option = document.createElement("button");
        option.type = "button";
        option.className = "address-option";
        option.setAttribute("role", "option");
        option.setAttribute("aria-selected", "false");
        option.textContent = item.label;
        option.addEventListener("mousedown", (event) => {
          event.preventDefault();
          applySuggestion(item);
        });
        option.addEventListener("click", () => applySuggestion(item));
        listEl.append(option);
      });
      listEl.hidden = false;
    }

    streetInput.addEventListener("input", () => {
      if (timerId) window.clearTimeout(timerId);
      const q = streetInput.value.trim();
      if (q.length < 3) {
        hideList();
        return;
      }
      const localItems = localCustomerMatches(q);
      if (localItems.length) {
        renderSuggestions(localItems);
      }
      const myReq = ++requestCounter;
      timerId = window.setTimeout(async () => {
        const city = cityInput.value.trim();
        const state = stateInput.value.trim();
        const fullQuery = [q, city, state].filter(Boolean).join(", ");
        try {
          let remoteItems = await api(
            "/address-suggest?q=" + encodeURIComponent(fullQuery),
          );
          if (
            myReq === requestCounter &&
            (!remoteItems || !remoteItems.length) &&
            fullQuery !== q
          ) {
            remoteItems = await api(
              "/address-suggest?q=" + encodeURIComponent(q),
            );
          }
          if (myReq !== requestCounter || document.activeElement !== streetInput) return;
          const seen = new Set(localItems.map((i) => i.label.toLowerCase()));
          const merged = [...localItems];
          (remoteItems || []).forEach((item) => {
            if (item.label && !seen.has(item.label.toLowerCase())) {
              seen.add(item.label.toLowerCase());
              merged.push(item);
            }
          });
          renderSuggestions(merged.slice(0, 6));
        } catch {
          if (myReq === requestCounter && !localItems.length) hideList();
        }
      }, 280);
    });

    streetInput.addEventListener("keydown", (event) => {
      if (listEl.hidden || !currentItems.length) {
        if (event.key === "Escape") hideList();
        return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        activeIndex = (activeIndex + 1) % currentItems.length;
        updateActiveOption();
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        activeIndex =
          activeIndex <= 0 ? currentItems.length - 1 : activeIndex - 1;
        updateActiveOption();
      } else if (event.key === "Enter" && activeIndex >= 0) {
        event.preventDefault();
        applySuggestion(currentItems[activeIndex]);
      } else if (event.key === "Escape") {
        hideList();
      }
    });

    streetInput.addEventListener("blur", () => {
      window.setTimeout(hideList, 150);
    });
  }

  function setJobError(message) {
    const el = $("job-error");
    el.textContent = message || "";
    el.hidden = !message;
  }

  function renderServiceOptions(selectedId, fallbackServiceId = null) {
    const select = $("job-service");
    select.replaceChildren(new Option("Choose an option", ""));
    services.forEach((row) => {
      const opt = new Option(row.name, row.service_id);
      if (selectedId && Number(row.service_id) === Number(selectedId)) opt.selected = true;
      select.add(opt);
    });
    if (
      fallbackServiceId &&
      !services.some((s) => Number(s.service_id) === Number(fallbackServiceId))
    ) {
      const opt = new Option("Service #" + fallbackServiceId + " (inactive)", fallbackServiceId);
      if (Number(selectedId) === Number(fallbackServiceId)) opt.selected = true;
      select.add(opt);
    }
    $("save-job").disabled = !customers.length || (!services.length && !fallbackServiceId);
    setJobError(
      !customers.length || (!services.length && !fallbackServiceId)
        ? "An existing customer and an active service are needed before scheduling a job."
        : "",
    );
  }

  function renderJobAssignCheckboxes(selectedIds = []) {
    const container = $("job-assign-container");
    const list = $("job-assign-list");
    const selectedSet = new Set((selectedIds || []).map(Number));
    const activeTechs = technicians.filter((t) => t.is_active);
    list.replaceChildren();
    if (!activeTechs.length) {
      container.hidden = true;
      return;
    }
    activeTechs.forEach((tech) => {
      const label = document.createElement("label");
      label.className = "assign-check";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.value = String(tech.technician_id);
      cb.checked = selectedSet.has(tech.technician_id);
      label.append(cb, document.createTextNode(tech.first_name + " " + tech.last_name));
      list.append(label);
    });
    container.hidden = false;
  }

  async function api(path, options = {}) {
    const response = await fetch(path, {
      ...options,
      headers: { "Content-Type": "application/json", ...options.headers },
    });
    if (response.status === 204) return;
    const data = await response.json();
    if (!response.ok) {
      if (response.status === 401 && path !== "/auth/login") showLogin();
      throw new Error(data.error || "Unable to complete the request");
    }
    return data;
  }

  function showLogin() {
    viewGeneration++;
    currentUser = undefined;
    currentJobStatusFilter = "all";
    currentJobsSort = "priority";
    currentDashboardFilter = "all";
    currentDashboardSort = "priority";
    loadedJobs = [];
    editingJobId = null;
    editingCustomerId = null;
    returnToJobAfterCustomer = false;
    document.querySelectorAll("#jobs-filter-bar .filter-chip").forEach((c) =>
      c.classList.toggle("active", c.dataset.status === "all"),
    );
    document.querySelectorAll("#dashboard-filter-chips .dash-chip").forEach((c) =>
      c.classList.toggle("active", c.dataset.category === "all"),
    );
    if ($("jobs-sort")) $("jobs-sort").value = "priority";
    if ($("dashboard-sort")) $("dashboard-sort").value = "priority";
    $("jobs-filter-bar").hidden = true;
    $("dashboard-section").hidden = true;
    $("account-section").hidden = true;
    $("help-section").hidden = true;
    $("job-draft-banner").hidden = true;
    $("job-editor").hidden = true;
    $("job-details").hidden = true;
    $("customer-editor").hidden = true;
    $("service-editor").hidden = true;
    $("employee-editor").hidden = true;
    $("administrator-editor").hidden = true;
    $("job-form").reset();
    $("account-profile-form").reset();
    $("account-email-form").reset();
    $("account-password-form").reset();
    if ($("help-search")) $("help-search").value = "";
    $("invite-dialog").close();
    $("workspace-view").hidden = true;
    $("login-view").hidden = false;
    $("records").replaceChildren();
    $("records").hidden = false;
    $("password").value = "";
    document.title = "CrewLink · Sign in";
  }

  function updateSidebarVisibility() {
    const navButtons = Array.from(
      document.querySelectorAll("#workspace-sidebar nav .nav-button"),
    );
    const visibleCount = navButtons.filter((btn) => !btn.hidden).length;
    $("workspace-sidebar").hidden = visibleCount <= 1;
  }

  function hideInlineConfirm(container) {
    container.hidden = true;
    container.classList.remove("danger-box");
    container.replaceChildren();
  }

  function showInlineConfirm(
    container,
    { message, confirmLabel, confirmClass = "primary", danger = false, onConfirm, onCancel },
  ) {
    container.classList.toggle("danger-box", danger);
    const msg = node("span", message);
    const actions = node("div", undefined, "job-actions");
    const confirmBtn = node("button", confirmLabel, confirmClass);
    confirmBtn.type = "button";
    const cancelBtn = node("button", "Cancel", "secondary");
    cancelBtn.type = "button";

    confirmBtn.addEventListener("click", async () => {
      confirmBtn.disabled = true;
      cancelBtn.disabled = true;
      try {
        await onConfirm();
      } finally {
        confirmBtn.disabled = false;
        cancelBtn.disabled = false;
      }
    });
    cancelBtn.addEventListener("click", () => {
      hideInlineConfirm(container);
      if (onCancel) onCancel();
    });

    actions.append(confirmBtn, cancelBtn);
    container.replaceChildren(msg, actions);
    container.hidden = false;
    confirmBtn.focus();
  }

  function showWorkspace(user) {
    viewGeneration++;
    currentUser = user;
    $("login-view").hidden = true;
    $("workspace-view").hidden = false;
    $("user-email").textContent = user.email;
    $("role-label").textContent =
      user.role === "owner"
        ? "Owner"
        : user.role === "administrator"
          ? "Administrator"
          : "Employee";
    $("dashboard-nav").hidden = user.role === "administrator";
    $("customers-nav").hidden = user.role !== "owner";
    $("invite-employee").hidden = user.role !== "owner";
    $("employees-nav").hidden = user.role === "technician";
    $("jobs-nav").hidden = user.role === "administrator";
    $("account-nav").hidden = false;
    $("help-nav").hidden = false;
    $("jobs-nav-label").textContent =
      user.role === "owner" ? "Jobs" : "My Jobs";
    updateSidebarVisibility();
    document.title = "CrewLink · Workspace";
    loadPage(user.role === "administrator" ? "employees" : "dashboard");
  }

  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function localSchedule(date, time) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time))
      return null;
    const scheduled = new Date(date + "T" + time);
    const [year, month, day] = date.split("-").map(Number);
    const [hours, minutes] = time.split(":").map(Number);
    if (
      !Number.isFinite(scheduled.getTime()) ||
      scheduled.getFullYear() !== year ||
      scheduled.getMonth() !== month - 1 ||
      scheduled.getDate() !== day ||
      scheduled.getHours() !== hours ||
      scheduled.getMinutes() !== minutes
    )
      return null;
    return scheduled;
  }

  function formatDateInput(dateObj) {
    return (
      dateObj.getFullYear().toString().padStart(4, "0") +
      "-" +
      (dateObj.getMonth() + 1).toString().padStart(2, "0") +
      "-" +
      dateObj.getDate().toString().padStart(2, "0")
    );
  }

  const DASHBOARD_CATEGORIES = [
    {
      key: "overdue",
      label: "Overdue",
      sectionTitle: "Overdue Jobs",
      subtitle: "Scheduled time has passed and work has not started yet.",
      emptyNote: "No overdue jobs.",
      rank: 0,
    },
    {
      key: "in_progress",
      label: "In progress",
      sectionTitle: "In Progress Jobs",
      subtitle: "Currently underway in the field.",
      emptyNote: "No jobs currently in progress.",
      rank: 1,
    },
    {
      key: "future",
      label: "Future",
      sectionTitle: "Future Jobs",
      subtitle: "Upcoming scheduled work.",
      emptyNote: "No upcoming scheduled jobs.",
      rank: 2,
    },
    {
      key: "requested",
      label: "Unscheduled",
      sectionTitle: "Unscheduled & Requested Jobs",
      subtitle: "Awaiting a scheduled date and time.",
      emptyNote: "No unscheduled requests.",
      rank: 3,
    },
    {
      key: "completed",
      label: "Completed",
      sectionTitle: "Completed Jobs",
      subtitle: "Recently finished jobs.",
      emptyNote: "No completed jobs yet.",
      rank: 4,
    },
  ];

  function classifyJob(job, nowMs = Date.now()) {
    if (job.status === "completed") return "completed";
    if (job.status === "in_progress") return "in_progress";
    if (job.scheduled_at) {
      const scheduledMs = new Date(job.scheduled_at).getTime();
      if (Number.isFinite(scheduledMs) && scheduledMs < nowMs) {
        return "overdue";
      }
      return "future";
    }
    return "requested";
  }

  function formatDurationShort(ms) {
    const absMins = Math.max(1, Math.round(Math.abs(ms) / 60000));
    if (absMins < 60) return absMins + "m";
    const hours = Math.floor(absMins / 60);
    const mins = absMins % 60;
    if (hours < 24) return mins ? hours + "h " + mins + "m" : hours + "h";
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    return remHours ? days + "d " + remHours + "h" : days + "d";
  }

  function formatRelativeJobTime(job, category, nowMs = Date.now()) {
    if (category === "completed") {
      if (job.completed_at) {
        return "Completed " + new Date(job.completed_at).toLocaleDateString();
      }
      return "Completed";
    }
    if (!job.scheduled_at) return "Awaiting schedule";
    const scheduledMs = new Date(job.scheduled_at).getTime();
    if (!Number.isFinite(scheduledMs)) return "Not scheduled";
    const diff = scheduledMs - nowMs;
    if (category === "overdue") {
      return "Overdue by " + formatDurationShort(-diff);
    }
    if (category === "future") {
      return "Starts in " + formatDurationShort(diff);
    }
    if (diff < 0) {
      return "Scheduled " + formatDurationShort(-diff) + " ago";
    }
    return "Scheduled in " + formatDurationShort(diff);
  }

  function compareScheduleAsc(a, b) {
    const aMs = a.scheduled_at ? new Date(a.scheduled_at).getTime() : Infinity;
    const bMs = b.scheduled_at ? new Date(b.scheduled_at).getTime() : Infinity;
    if (aMs !== bMs) return aMs - bMs;
    return a.job_id - b.job_id;
  }

  function compareScheduleDesc(a, b) {
    const aMs = a.scheduled_at ? new Date(a.scheduled_at).getTime() : -Infinity;
    const bMs = b.scheduled_at ? new Date(b.scheduled_at).getTime() : -Infinity;
    if (aMs !== bMs) return bMs - aMs;
    return b.job_id - a.job_id;
  }

  function sortJobsByMode(jobs, sortMode, nowMs = Date.now()) {
    const rankMap = new Map(DASHBOARD_CATEGORIES.map((c) => [c.key, c.rank]));
    const copy = [...jobs];
    copy.sort((a, b) => {
      if (sortMode === "soonest") return compareScheduleAsc(a, b);
      if (sortMode === "latest") return compareScheduleDesc(a, b);
      if (sortMode === "title") {
        const cmp = (a.title || "").localeCompare(b.title || "");
        return cmp !== 0 ? cmp : a.job_id - b.job_id;
      }
      const catA = classifyJob(a, nowMs);
      const catB = classifyJob(b, nowMs);
      const rankDiff = (rankMap.get(catA) ?? 99) - (rankMap.get(catB) ?? 99);
      if (rankDiff !== 0) return rankDiff;
      if (catA === "completed") {
        const compA = a.completed_at
          ? new Date(a.completed_at).getTime()
          : a.scheduled_at
            ? new Date(a.scheduled_at).getTime()
            : 0;
        const compB = b.completed_at
          ? new Date(b.completed_at).getTime()
          : b.scheduled_at
            ? new Date(b.scheduled_at).getTime()
            : 0;
        if (compA !== compB) return compB - compA;
        return b.job_id - a.job_id;
      }
      if (catA === "requested") {
        return b.job_id - a.job_id;
      }
      return compareScheduleAsc(a, b);
    });
    return copy;
  }

  function createJobActionButtons(record, targetPage) {
    const buttons = node("div", undefined, "job-actions");
    const nextActions =
      record.status === "scheduled" || record.status === "requested"
        ? [{ value: "in_progress", label: "Start" }]
        : record.status === "in_progress"
          ? [{ value: "completed", label: "Complete" }]
          : record.status === "completed"
            ? [{ value: "in_progress", label: "Reopen" }]
            : [];
    nextActions.forEach(({ value, label }) => {
      const button = node("button", label, "secondary");
      button.type = "button";
      button.setAttribute("aria-label", label + " " + record.title);
      const submitStatus = async () => {
        button.disabled = true;
        try {
          await api("/jobs/" + record.job_id, {
            method: "PATCH",
            body: JSON.stringify({ status: value }),
          });
          await loadPage(targetPage);
        } catch (error) {
          $("workspace-message").textContent = error.message;
          button.disabled = false;
        }
      };
      button.addEventListener("click", async () => {
        if (value !== "completed") {
          await submitStatus();
          return;
        }
        const confirmWrap = node("div", undefined, "row-confirm");
        const confirmPrompt = node("span", "Mark complete?", "row-confirm-text");
        const yesBtn = node("button", "Confirm", "secondary");
        yesBtn.type = "button";
        const noBtn = node("button", "Cancel", "secondary");
        noBtn.type = "button";
        yesBtn.addEventListener("click", async () => {
          yesBtn.disabled = true;
          noBtn.disabled = true;
          try {
            await api("/jobs/" + record.job_id, {
              method: "PATCH",
              body: JSON.stringify({ status: value }),
            });
            await loadPage(targetPage);
          } catch (error) {
            $("workspace-message").textContent = error.message;
            buttons.replaceChildren(button);
          }
        });
        noBtn.addEventListener("click", () => {
          buttons.replaceChildren(button);
        });
        confirmWrap.append(confirmPrompt, yesBtn, noBtn);
        buttons.replaceChildren(confirmWrap);
        yesBtn.focus();
      });
      buttons.append(button);
    });
    return buttons;
  }

  function renderDashboard(jobs, isOwner) {
    const nowMs = Date.now();
    const customerMap = new Map(
      customers.map((c) => [c.customer_id, c.first_name + " " + c.last_name]),
    );
    const grouped = new Map(DASHBOARD_CATEGORIES.map((c) => [c.key, []]));
    jobs.forEach((job) => {
      const cat = classifyJob(job, nowMs);
      grouped.get(cat).push(job);
    });

    const summaryEl = $("dashboard-summary");
    summaryEl.replaceChildren();
    DASHBOARD_CATEGORIES.forEach((cat) => {
      const count = grouped.get(cat.key).length;
      const card = document.createElement("button");
      card.type = "button";
      card.id = "dash-card-" + cat.key;
      card.className = "kpi-card kpi-" + cat.key;
      if (currentDashboardFilter === cat.key) card.classList.add("active");
      card.setAttribute("aria-pressed", String(currentDashboardFilter === cat.key));

      const top = node("div", undefined, "kpi-card-top");
      top.append(
        node("span", cat.label, "kpi-label"),
        node("span", undefined, "kpi-dot"),
      );
      const countEl = node("strong", String(count), "kpi-count");
      const subEl = node("span", cat.subtitle, "kpi-sub");
      card.append(top, countEl, subEl);
      card.addEventListener("click", () => {
        currentDashboardFilter =
          currentDashboardFilter === cat.key ? "all" : cat.key;
        document
          .querySelectorAll("#dashboard-filter-chips .dash-chip")
          .forEach((chip) =>
            chip.classList.toggle(
              "active",
              chip.dataset.category === currentDashboardFilter,
            ),
          );
        renderDashboard(loadedJobs, isOwner);
      });
      summaryEl.append(card);
    });

    const groupsEl = $("dashboard-groups");
    groupsEl.replaceChildren();

    if (!jobs.length) {
      const emptyMsg = isOwner
        ? "No jobs yet. Create a job to see your schedule overview here."
        : "You have no assigned jobs yet. Check with your owner for your next assignment.";
      groupsEl.append(node("div", emptyMsg, "job-panel empty"));
      return;
    }

    const categoriesToShow =
      currentDashboardFilter === "all"
        ? DASHBOARD_CATEGORIES
        : DASHBOARD_CATEGORIES.filter((c) => c.key === currentDashboardFilter);

    categoriesToShow.forEach((cat) => {
      const rawItems = grouped.get(cat.key) || [];
      if (currentDashboardFilter === "all" && rawItems.length === 0) {
        return;
      }
      const items = sortJobsByMode(rawItems, currentDashboardSort, nowMs);

      const section = node("section", undefined, "job-panel dash-group dash-group-" + cat.key);
      const header = node("div", undefined, "dash-group-header");
      const titleWrap = node("div", undefined, "dash-group-title-wrap");
      const heading = node("h2", cat.sectionTitle);
      const countPill = node("span", String(items.length), "dash-count-pill dash-pill-" + cat.key);
      titleWrap.append(heading, countPill);
      header.append(titleWrap, node("p", cat.subtitle, "muted dash-group-sub"));
      section.append(header);

      if (!items.length) {
        section.append(node("div", cat.emptyNote, "empty"));
        groupsEl.append(section);
        return;
      }

      const list = node("div", undefined, "dash-job-list");
      items.forEach((job) => {
        const card = node("article", undefined, "dash-job-card dash-card-" + cat.key);
        const main = node("div", undefined, "dash-job-main");

        const topRow = node("div", undefined, "dash-job-top");
        const titleBtn = node("button", job.title, "text-button dash-job-title");
        titleBtn.type = "button";
        titleBtn.addEventListener("click", () => showJob(job));

        const badges = node("div", undefined, "dash-job-badges");
        if (cat.key === "overdue") {
          badges.append(node("span", "Overdue", "dash-pill dash-pill-overdue"));
        } else if (cat.key === "future") {
          badges.append(node("span", "Upcoming", "dash-pill dash-pill-future"));
        }
        badges.append(
          node("span", job.status.replaceAll("_", " "), "status " + job.status),
        );
        topRow.append(titleBtn, badges);

        const desc = node("p", job.description, "dash-job-desc");

        const meta = node("div", undefined, "dash-job-meta");
        const relText = formatRelativeJobTime(job, cat.key, nowMs);
        meta.append(node("span", relText, "dash-rel-time dash-rel-" + cat.key));
        if (job.scheduled_at) {
          meta.append(
            node("span", new Date(job.scheduled_at).toLocaleString(), "dash-meta-item"),
          );
        }
        if (isOwner) {
          const custName = customerMap.get(job.customer_id);
          if (custName) {
            meta.append(node("span", "Customer: " + custName, "dash-meta-item"));
          }
          const assignedText =
            job.assigned_names && job.assigned_names.length
              ? job.assigned_names.join(", ")
              : "Unassigned";
          meta.append(
            node(
              "span",
              "Crew: " + assignedText,
              "dash-meta-item" + (job.assigned_names?.length ? "" : " unassigned"),
            ),
          );
        }
        const shortLoc = [job.service_street, job.service_city]
          .filter(Boolean)
          .join(", ");
        const fullLoc = [
          job.service_street,
          job.service_city,
          job.service_state,
          job.service_zip_code,
        ]
          .filter(Boolean)
          .join(", ");
        if (shortLoc) {
          const locSpan = node("span", shortLoc, "dash-meta-item");
          if (fullLoc) {
            locSpan.append(" · ", createMapLink(fullLoc, "Map →"));
          }
          meta.append(locSpan);
        }

        main.append(topRow, desc, meta);

        const sideActions = node("div", undefined, "dash-job-actions");
        const viewBtn = node("button", "Details", "secondary");
        viewBtn.type = "button";
        viewBtn.addEventListener("click", () => showJob(job));
        const statusButtons = createJobActionButtons(job, "dashboard");
        sideActions.append(statusButtons, viewBtn);

        card.append(main, sideActions);
        list.append(card);
      });

      section.append(list);
      groupsEl.append(section);
    });

    if (!groupsEl.children.length) {
      groupsEl.append(node("div", "No jobs match the selected overview filter.", "job-panel empty"));
    }
  }

  function renderRecordsTable(records, page, isOwner) {
    const nowMs = Date.now();
    let displayRecords = records;
    if (page === "jobs") {
      if (currentJobStatusFilter === "overdue") {
        displayRecords = records.filter((r) => classifyJob(r, nowMs) === "overdue");
      } else if (currentJobStatusFilter !== "all") {
        displayRecords = records.filter(
          (r) => r.status === currentJobStatusFilter,
        );
      }
      displayRecords = sortJobsByMode(displayRecords, currentJobsSort, nowMs);
    }
    if (!displayRecords.length) {
      let emptyMsg;
      if (page === "customers") {
        emptyMsg = "No customers yet.";
      } else if (records.length > 0) {
        emptyMsg =
          "No " + currentJobStatusFilter.replaceAll("_", " ") + " jobs found.";
      } else if (isOwner) {
        emptyMsg = "No jobs yet. New jobs will appear here.";
      } else {
        emptyMsg =
          "You have no assigned jobs yet. Check with your owner for your next assignment.";
      }
      $("records").replaceChildren(node("div", emptyMsg, "empty"));
      return;
    }
    const table = node("table");
    const caption = node(
      "caption",
      page === "jobs" ? "Accessible jobs" : "Customer directory",
      "visually-hidden",
    );
    table.append(caption);
    const head = node("thead");
    const header = node("tr");
    const labels =
      page === "jobs"
        ? ["Job", "Location", "Schedule", "Assigned", "Status", "Progress"]
        : ["Customer", "Email", "Phone", "City", ""];
    labels.forEach((label) => {
      const th = node("th", label);
      th.scope = "col";
      header.append(th);
    });
    head.append(header);
    table.append(head);
    const body = node("tbody");
    displayRecords.forEach((record) => {
      const row = node("tr");
      if (page === "customers") {
        [
          record.first_name + " " + record.last_name,
          record.email,
          record.phone,
          record.city,
        ].forEach((text) => row.append(node("td", text)));
        const actionsTd = node("td");
        const btnWrap = node("div", undefined, "job-actions");
        const viewBtn = node("button", "View", "secondary");
        viewBtn.type = "button";
        viewBtn.setAttribute(
          "aria-label",
          "View " + record.first_name + " " + record.last_name,
        );
        viewBtn.addEventListener("click", () => showCustomer(record));
        const editBtn = node("button", "Edit", "secondary");
        editBtn.type = "button";
        editBtn.setAttribute(
          "aria-label",
          "Edit " + record.first_name + " " + record.last_name,
        );
        editBtn.addEventListener("click", () => openCustomerEditor(record));
        btnWrap.append(viewBtn, editBtn);
        actionsTd.append(btnWrap);
        row.append(actionsTd);
      } else {
        const category = classifyJob(record, nowMs);
        if (category === "overdue") row.classList.add("row-overdue");
        const title = node("td");
        const titleCell = node("div", undefined, "job-title-cell");
        const detailsButton = node("button", record.title, "text-button");
        detailsButton.type = "button";
        detailsButton.addEventListener("click", () => showJob(record));
        titleCell.append(detailsButton, node("span", record.description, "small"));
        title.append(titleCell);

        const locationTd = node("td");
        const shortLoc = [record.service_street, record.service_city]
          .filter(Boolean)
          .join(", ");
        const fullLoc = [
          record.service_street,
          record.service_city,
          record.service_state,
          record.service_zip_code,
        ]
          .filter(Boolean)
          .join(", ");
        const locWrap = node("div", undefined, "location-cell");
        locWrap.append(node("span", shortLoc || "Not specified"));
        if (fullLoc) {
          locWrap.append(createMapLink(fullLoc, "View on Google Maps →"));
        }
        locationTd.append(locWrap);

        const assignedTd = node("td");
        if (record.assigned_names && record.assigned_names.length) {
          assignedTd.append(
            node("span", record.assigned_names.join(", "), "assigned-techs"),
          );
        } else {
          assignedTd.append(
            node("span", "Unassigned", "assigned-techs unassigned"),
          );
        }
        row.append(
          title,
          locationTd,
          node(
            "td",
            record.scheduled_at
              ? new Date(record.scheduled_at).toLocaleString()
              : "Not scheduled",
          ),
          assignedTd,
        );
        const status = node("td");
        const statusWrap = node("div", undefined, "status-stack");
        statusWrap.append(
          node(
            "span",
            record.status.replaceAll("_", " "),
            "status " + record.status,
          ),
        );
        if (category === "overdue") {
          statusWrap.append(node("span", "Overdue", "dash-pill dash-pill-overdue"));
        }
        status.append(statusWrap);
        row.append(status);
        const actions = node("td");
        actions.append(createJobActionButtons(record, "jobs"));
        row.append(actions);
      }
      body.append(row);
    });
    table.append(body);
    $("records").replaceChildren(table);
  }

  function renderTeamTable(employees) {
    if (!employees.length) {
      $("records").replaceChildren(
        node("div", "No employee accounts yet.", "empty"),
      );
      return;
    }
    const table = node("table");
    table.append(node("caption", "Employee accounts", "visually-hidden"));
    const head = node("thead");
    const header = node("tr");
    ["Employee", "Email", "Phone", "Access", ""].forEach((label) => {
      const th = node("th", label);
      th.scope = "col";
      header.append(th);
    });
    head.append(header);
    table.append(head);
    const body = node("tbody");
    employees.forEach((employee) => {
      const row = node("tr");
      row.append(
        node("td", employee.first_name + " " + employee.last_name),
        node("td", employee.email),
        node("td", employee.phone),
        node("td", employee.is_active ? "Active" : "Deactivated"),
      );
      const actionCell = node("td");
      const action = node(
        "button",
        employee.is_active ? "Deactivate" : "Deactivated",
        "secondary",
      );
      action.type = "button";
      action.disabled = !employee.is_active;
      action.setAttribute(
        "aria-label",
        "Deactivate " + employee.first_name + " " + employee.last_name,
      );
      action.addEventListener("click", async () => {
        if (
          !confirm(
            "Deactivate " +
              employee.first_name +
              " " +
              employee.last_name +
              "? They will no longer be able to sign in.",
          )
        )
          return;
        action.disabled = true;
        try {
          await api("/employees/" + employee.technician_id, {
            method: "DELETE",
            body: "{}",
          });
          await loadPage("employees");
        } catch (error) {
          $("workspace-message").textContent = error.message;
          action.disabled = false;
        }
      });
      actionCell.append(action);
      row.append(actionCell);
      body.append(row);
    });
    table.append(body);
    $("records").replaceChildren(table);
  }

  async function fetchJobsForWorkspace(isOwner) {
    if (isOwner) {
      const [jobRows, customerRows, techRows] = await Promise.all([
        api("/jobs"),
        api("/customers"),
        api("/technicians").catch(() => []),
      ]);
      customers = customerRows;
      technicians = techRows || [];
      refreshCitySuggestions();
      const techMap = new Map(technicians.map((t) => [t.technician_id, t]));
      await Promise.all(
        jobRows.map(async (job) => {
          try {
            const assignments = await api("/jobs/" + job.job_id + "/assignments");
            job.assigned_ids = assignments.map((a) => a.technician_id);
            job.assigned_names = assignments
              .map((a) => {
                const tech = techMap.get(a.technician_id);
                return tech ? tech.first_name + " " + tech.last_name : null;
              })
              .filter(Boolean);
          } catch {
            job.assigned_ids = [];
            job.assigned_names = [];
          }
        }),
      );
      return jobRows;
    }
    const records = await api("/jobs");
    records.forEach((job) => {
      job.assigned_names = ["Assigned to you"];
    });
    return records;
  }

  function renderAccountOverview(profile) {
    const fullName = [profile.first_name, profile.last_name]
      .filter(Boolean)
      .join(" ")
      .trim();
    const initials = fullName
      ? fullName
          .split(/\s+/)
          .slice(0, 2)
          .map((part) => part[0]?.toUpperCase() || "")
          .join("")
      : (profile.email?.[0] || "C").toUpperCase();
    $("account-avatar").textContent = initials || "CL";
    $("account-display-name").textContent = fullName || profile.email;
    const joined = profile.created_at
      ? new Date(profile.created_at).toLocaleDateString()
      : "";
    $("account-meta").textContent =
      profile.email + (joined ? " · Member since " + joined : "");
    $("account-role-pill").textContent =
      profile.role === "owner"
        ? "Owner"
        : profile.role === "administrator"
          ? "Administrator"
          : "Employee";
    $("account-company-pill").textContent = profile.company_name || "CrewLink";
  }

  function populateAccountForms(profile) {
    renderAccountOverview(profile);
    $("account-first-name").value = profile.first_name || "";
    $("account-last-name").value = profile.last_name || "";
    $("account-phone").value = profile.phone || "";
    $("account-email").value = profile.email || "";
    $("account-email-password").value = "";
    $("account-password-form").reset();
    $("account-new-password").type = "password";
    $("account-confirm-password").type = "password";
    $("toggle-account-passwords").textContent = "Show";
    $("toggle-account-passwords").setAttribute("aria-pressed", "false");
    const isEmployee = profile.role === "technician";
    $("account-first-name").required = isEmployee;
    $("account-last-name").required = isEmployee;
    $("account-phone").required = isEmployee;
    [
      "account-profile-error",
      "account-profile-status",
      "account-email-error",
      "account-email-status",
      "account-password-error",
      "account-password-status",
    ].forEach((id) => {
      $(id).hidden = true;
      $(id).textContent = "";
    });
  }

  function renderHelpRoleBanner() {
    const role = currentUser?.role;
    const banner = $("help-role-banner");
    if (!banner) return;
    if (role === "owner") {
      banner.textContent =
        "You are signed in as an Owner. You have full access to Dashboard, Jobs, Customers, Services, Employees, Employee Invites, and Account settings.";
    } else if (role === "administrator") {
      banner.textContent =
        "You are signed in as an Administrator. You can create and deactivate employee accounts on the Employees page and manage your own Account settings.";
    } else {
      banner.textContent =
        "You are signed in as an Employee. Use Dashboard and My Jobs to view assigned work, open directions, and update job progress.";
    }
  }

  function filterHelpCards(query) {
    const q = (query || "").trim().toLowerCase();
    const cards = Array.from(document.querySelectorAll("#help-cards .help-card"));
    let visible = 0;
    cards.forEach((card) => {
      const text = (
        (card.dataset.keywords || "") +
        " " +
        (card.textContent || "")
      ).toLowerCase();
      const matches = !q || text.includes(q);
      card.hidden = !matches;
      if (matches) visible++;
    });
    $("help-empty").hidden = visible > 0;
    $("help-search-clear").hidden = !q;
  }

  async function loadPage(page) {
    currentPage = page;
    $("job-editor").hidden = true;
    $("job-details").hidden = true;
    $("customer-editor").hidden = true;
    $("service-editor").hidden = true;
    $("employee-editor").hidden = true;
    $("administrator-editor").hidden = true;
    $("dashboard-section").hidden = page !== "dashboard";
    $("account-section").hidden = page !== "account";
    $("help-section").hidden = page !== "help";
    $("records").hidden = !["jobs", "customers", "employees"].includes(page);
    $("jobs-filter-bar").hidden = page !== "jobs";
    $("new-job").hidden =
      !["jobs", "dashboard"].includes(page) || currentUser?.role !== "owner";
    $("new-customer").hidden =
      page !== "customers" || currentUser?.role !== "owner";
    $("new-employee").hidden =
      page !== "employees" ||
      !["owner", "administrator"].includes(currentUser?.role);
    $("new-administrator").hidden =
      page !== "employees" || currentUser?.role !== "owner";
    const generation = ++viewGeneration;
    const isOwner = currentUser?.role === "owner";
    $("page-title").textContent =
      page === "dashboard"
        ? "Dashboard"
        : page === "customers"
          ? "Customers"
          : page === "employees"
            ? "Employees"
            : page === "account"
              ? "Account"
              : page === "help"
                ? "Help"
                : isOwner
                  ? "Jobs"
                  : "My Jobs";
    $("page-subtitle").textContent =
      page === "dashboard"
        ? isOwner
          ? "At-a-glance overview of overdue, active, upcoming, and completed jobs."
          : "Your schedule overview by urgency — overdue, active, upcoming, and completed."
        : page === "customers"
          ? "Your customer directory, all in one place."
          : page === "employees"
            ? "Create employee accounts and manage access to your team."
            : page === "account"
              ? "Manage your email address, password, and personal information."
              : page === "help"
                ? "Everything you need to know about using CrewLink."
                : isOwner
                  ? "An overview of the work your crew has on the go."
                  : "Your assigned work. Start a job or mark it complete.";
    $("dashboard-nav").classList.toggle("active", page === "dashboard");
    $("jobs-nav").classList.toggle("active", page === "jobs");
    $("customers-nav").classList.toggle("active", page === "customers");
    $("employees-nav").classList.toggle("active", page === "employees");
    $("account-nav").classList.toggle("active", page === "account");
    $("help-nav").classList.toggle("active", page === "help");
    $("records").replaceChildren();
    $("workspace-message").textContent = page === "help" ? "" : "Loading…";
    updateDraftBanner();
    try {
      if (page === "help") {
        renderHelpRoleBanner();
        filterHelpCards($("help-search")?.value || "");
        return;
      }

      if (page === "account") {
        const profile = await api("/account");
        if (generation !== viewGeneration || currentPage !== page || !currentUser)
          return;
        $("workspace-message").textContent = "";
        populateAccountForms(profile);
        return;
      }

      let records;
      if (page === "employees") {
        records = await api("/employees");
      } else if (page === "jobs" || page === "dashboard") {
        records = await fetchJobsForWorkspace(isOwner);
        loadedJobs = records;
      } else {
        records = await api("/" + page);
        if (page === "customers") {
          customers = records;
          refreshCitySuggestions();
        }
      }

      if (generation !== viewGeneration || currentPage !== page || !currentUser)
        return;
      $("workspace-message").textContent = "";
      if (page === "employees") renderTeamTable(records);
      else if (page === "dashboard") renderDashboard(records, isOwner);
      else renderRecordsTable(records, page, isOwner);
      updateDraftBanner();
    } catch (error) {
      $("workspace-message").textContent = error.message;
    }
  }

  function showJob(job, saved = false) {
    const details = $("job-details");
    const isOwner = currentUser?.role === "owner";
    const detailToken = ++jobDetailGeneration;

    const heading = node(
      "h2",
      saved ? (job.scheduled_at ? "Job scheduled" : "Job created") : job.title,
    );

    const meta = document.createElement("div");
    meta.className = "job-meta";
    meta.append(
      node("span", job.status.replaceAll("_", " "), "status " + job.status),
      node(
        "span",
        job.scheduled_at ? new Date(job.scheduled_at).toLocaleString() : "Not scheduled",
        "muted",
      ),
    );

    const customerRec = customers.find((c) => c.customer_id === job.customer_id);
    const customerName = customerRec
      ? customerRec.first_name + " " + customerRec.last_name
      : "Customer #" + job.customer_id;

    const addressParts = [
      job.service_street,
      job.service_city,
      job.service_state,
      job.service_zip_code,
    ].filter(Boolean);
    const address = addressParts.join(", ");

    const list = node("dl");
    [
      ["Status", job.status.replaceAll("_", " ")],
      ["Job", job.title],
      ["Description", job.description],
      ["Customer", customerName],
      ["Instructions", job.instructions || "None"],
    ].forEach(([label, value]) => list.append(node("dt", label), node("dd", value)));

    const locDt = node("dt", "Location");
    const locDd = document.createElement("dd");
    locDd.textContent = address || "Not specified";
    const locMapLink = address ? createMapLink(address, "View on Google Maps →") : null;
    if (locMapLink) {
      locMapLink.hidden = true;
      locDd.append(" ", locMapLink);
    }
    list.append(locDt, locDd);

    const actionRow = document.createElement("div");
    actionRow.className = "job-actions detail-actions";
    const detailConfirmBox = document.createElement("div");
    detailConfirmBox.className = "inline-confirm";
    detailConfirmBox.setAttribute("role", "alert");
    detailConfirmBox.hidden = true;

    const nextActions =
      job.status === "scheduled" || job.status === "requested"
        ? [{ value: "in_progress", label: "Start job" }]
        : job.status === "in_progress"
          ? [{ value: "completed", label: "Mark complete" }]
          : job.status === "completed"
            ? [{ value: "in_progress", label: "Reopen" }]
            : [];
    nextActions.forEach(({ value, label }) => {
      const btn = node("button", label, "secondary");
      btn.type = "button";
      const runStatusUpdate = async () => {
        btn.disabled = true;
        try {
          const updatedJob = await api("/jobs/" + job.job_id, {
            method: "PATCH",
            body: JSON.stringify({ status: value }),
          });
          const targetPage = currentPage === "dashboard" ? "dashboard" : "jobs";
          await loadPage(targetPage);
          showJob(updatedJob);
        } catch (err) {
          $("workspace-message").textContent = err.message;
          btn.disabled = false;
        }
      };
      btn.addEventListener("click", async () => {
        if (value !== "completed") {
          await runStatusUpdate();
          return;
        }
        showInlineConfirm(detailConfirmBox, {
          message: "Are you sure you want to mark this job as completed?",
          confirmLabel: "Yes, mark complete",
          onConfirm: runStatusUpdate,
        });
      });
      actionRow.append(btn);
    });
    const backBtn = node(
      "button",
      currentPage === "dashboard" ? "← Back to dashboard" : "← Back to jobs",
      "secondary",
    );
    backBtn.type = "button";
    backBtn.addEventListener("click", () => {
      details.hidden = true;
    });
    actionRow.append(backBtn);

    let rescheduleForm;
    if (isOwner) {
      const editButton = node("button", "Edit job", "secondary");
      editButton.type = "button";
      editButton.addEventListener("click", () => openJobEditor({ mode: "edit", job }));
      actionRow.append(editButton);

      const rescheduleButton = node(
        "button",
        job.scheduled_at ? "Reschedule job" : "Schedule job",
        "secondary",
      );
      rescheduleButton.type = "button";
      rescheduleButton.addEventListener("click", () => {
        rescheduleForm.hidden = false;
        dateInput.focus();
      });
      actionRow.append(rescheduleButton);

      rescheduleForm = document.createElement("form");
      rescheduleForm.className = "job-form-grid";
      rescheduleForm.hidden = true;
      const scheduledAt = job.scheduled_at ? new Date(job.scheduled_at) : null;
      const dateField = document.createElement("div");
      const dateLabel = node("label", "Date");
      const dateInput = document.createElement("input");
      dateInput.name = "date";
      dateInput.type = "date";
      dateInput.required = true;
      if (scheduledAt && Number.isFinite(scheduledAt.getTime())) {
        dateInput.value = formatDateInput(scheduledAt);
      }
      dateField.append(dateLabel, dateInput);
      dateLabel.htmlFor = "reschedule-date-" + job.job_id;
      dateInput.id = dateLabel.htmlFor;

      const timeField = document.createElement("div");
      const timeLabel = node("label", "Time");
      const timePicker = document.createElement("div");
      timePicker.className = "time-picker";
      const hourSelect = document.createElement("select");
      hourSelect.id = "reschedule-hour-" + job.job_id;
      hourSelect.setAttribute("aria-label", "Hour");
      const minuteSelect = document.createElement("select");
      minuteSelect.id = "reschedule-minute-" + job.job_id;
      minuteSelect.setAttribute("aria-label", "Minute");
      const ampmSelect = document.createElement("select");
      ampmSelect.id = "reschedule-ampm-" + job.job_id;
      ampmSelect.setAttribute("aria-label", "AM or PM");
      populateTimeSelects(hourSelect, minuteSelect, ampmSelect, scheduledAt);
      timeLabel.htmlFor = hourSelect.id;
      timePicker.append(hourSelect, node("span", ":", "time-sep"), minuteSelect, ampmSelect);
      timeField.append(timeLabel, timePicker);

      const timeZoneNote = node(
        "p",
        "Date and time use your time zone: " +
          Intl.DateTimeFormat().resolvedOptions().timeZone,
        "muted full-width",
      );
      const scheduleError = node("p", "", "error full-width");
      scheduleError.hidden = true;
      scheduleError.setAttribute("role", "alert");
      const formActions = node("div", undefined, "job-actions full-width");
      const saveSchedule = node("button", "Save new schedule", "primary");
      saveSchedule.type = "submit";
      const cancelSchedule = node("button", "Cancel", "secondary");
      cancelSchedule.type = "button";
      cancelSchedule.addEventListener("click", () => {
        rescheduleForm.hidden = true;
        scheduleError.hidden = true;
      });
      formActions.append(saveSchedule, cancelSchedule);
      rescheduleForm.append(
        dateField,
        timeField,
        timeZoneNote,
        scheduleError,
        formActions,
      );
      rescheduleForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        const scheduled = localSchedule(
          dateInput.value,
          readTime24(hourSelect, minuteSelect, ampmSelect),
        );
        if (!scheduled) {
          scheduleError.textContent = "Choose a valid local date and time.";
          scheduleError.hidden = false;
          return;
        }
        saveSchedule.disabled = true;
        cancelSchedule.disabled = true;
        scheduleError.hidden = true;
        try {
          const updatedJob = await api("/jobs/" + job.job_id, {
            method: "PATCH",
            body: JSON.stringify({ scheduled_at: scheduled.toISOString() }),
          });
          const targetPage = currentPage === "dashboard" ? "dashboard" : "jobs";
          await loadPage(targetPage);
          if (currentUser?.role === "owner" && currentPage === targetPage)
            showJob(updatedJob);
        } catch (error) {
          scheduleError.textContent = error.message;
          scheduleError.hidden = false;
        } finally {
          saveSchedule.disabled = false;
          cancelSchedule.disabled = false;
        }
      });
    }

    const layout = document.createElement("div");
    layout.className = "job-details-layout";
    const mainCol = document.createElement("div");
    mainCol.className = "job-details-main";
    mainCol.append(heading, meta, list, actionRow, detailConfirmBox);
    if (rescheduleForm) mainCol.append(rescheduleForm);

    const mapCol = document.createElement("aside");
    mapCol.className = "job-details-map";
    mapCol.hidden = true;
    layout.append(mainCol, mapCol);
    details.replaceChildren(layout);

    if (job.service_street && job.service_city && job.service_state) {
      const verifyParams = new window.URLSearchParams({
        street: job.service_street,
        city: job.service_city,
        state: job.service_state,
        zip_code: job.service_zip_code || "",
      });
      api("/address-verify?" + verifyParams.toString())
        .then((result) => {
          if (detailToken !== jobDetailGeneration || details.hidden || !result?.valid) {
            return;
          }
          const mapQuery = result.query || address;
          if (locMapLink) {
            locMapLink.href = mapsSearchUrl(mapQuery);
            locMapLink.hidden = false;
          }
          const mapHeader = document.createElement("div");
          mapHeader.className = "job-details-map-header";
          mapHeader.append(
            node("h3", "Location map"),
            createMapLink(mapQuery, "Open in Google Maps →"),
          );
          const iframe = document.createElement("iframe");
          iframe.className = "job-map-frame";
          iframe.title = "Google Maps view for " + mapQuery;
          iframe.loading = "lazy";
          iframe.referrerPolicy = "no-referrer-when-downgrade";
          iframe.src =
            "https://www.google.com/maps?q=" +
            encodeURIComponent(mapQuery) +
            "&z=15&output=embed";
          mapCol.replaceChildren(mapHeader, iframe);
          mapCol.hidden = false;
          layout.classList.add("has-map");
        })
        .catch(() => {
          // Keep map hidden when address verification fails or is unavailable.
        });
    }

    if (isOwner) {
      const assignedEmployees = node("dd", "Loading…");
      list.append(node("dt", "Assigned employees"), assignedEmployees);
      const assignSection = document.createElement("section");
      assignSection.className = "assign-section";
      assignSection.append(node("h3", "Assign Employees"));
      const assignStatus = node("p", "Loading employees…", "muted");
      assignSection.append(assignStatus);
      mainCol.append(assignSection);

      Promise.all([api("/technicians"), api("/jobs/" + job.job_id + "/assignments")])
        .then(([techs, assignments]) => {
          const assignedIds = new Set(assignments.map((a) => a.technician_id));
          const updateAssignedEmployees = (ids) => {
            const names = techs
              .filter((tech) => ids.has(tech.technician_id))
              .map(
                (tech) =>
                  tech.first_name +
                  " " +
                  tech.last_name +
                  (tech.is_active ? "" : " (inactive)"),
              );
            assignedEmployees.textContent = names.join(", ") || "Unassigned";
            return names;
          };
          updateAssignedEmployees(assignedIds);
          assignStatus.remove();

          const activeEmployees = techs.filter((tech) => tech.is_active);
          if (!activeEmployees.length) {
            assignSection.append(node("p", "No active employees found.", "muted"));
          }
          const hasInactiveAssignment = techs.some(
            (tech) => !tech.is_active && assignedIds.has(tech.technician_id),
          );
          const inactiveNotice = node(
            "p",
            "Saving removes inactive employees from this job.",
            "muted",
          );
          if (hasInactiveAssignment) assignSection.append(inactiveNotice);
          if (!activeEmployees.length && !hasInactiveAssignment) return;

          const form = document.createElement("form");
          form.className = "assign-form";
          const employeeOptions = activeEmployees.map((tech) => {
            const label = document.createElement("label");
            label.className = "assign-check";
            const checkbox = document.createElement("input");
            checkbox.type = "checkbox";
            checkbox.value = String(tech.technician_id);
            checkbox.checked = assignedIds.has(tech.technician_id);
            label.append(
              checkbox,
              document.createTextNode(tech.first_name + " " + tech.last_name),
            );
            form.append(label);
            return checkbox;
          });
          const saveBtn = node("button", "Save assignments", "secondary assign-save");
          saveBtn.type = "submit";
          const assignConfirmBox = document.createElement("div");
          assignConfirmBox.className = "inline-confirm";
          assignConfirmBox.setAttribute("role", "alert");
          assignConfirmBox.hidden = true;
          const assignError = node("p", "", "error");
          assignError.hidden = true;
          form.append(assignConfirmBox, saveBtn, assignError);
          assignSection.append(form);

          const feedback = node("p", "", "muted");
          feedback.setAttribute("role", "status");
          form.append(feedback);
          form.addEventListener("change", () => {
            feedback.textContent = "";
            hideInlineConfirm(assignConfirmBox);
          });
          const commitAssignments = async (selectedIds) => {
            hideInlineConfirm(assignConfirmBox);
            saveBtn.disabled = true;
            employeeOptions.forEach((option) => {
              option.disabled = true;
            });
            assignError.hidden = true;
            feedback.textContent = "";
            try {
              await api("/jobs/" + job.job_id + "/assignments", {
                method: "PUT",
                body: JSON.stringify({ technician_ids: selectedIds }),
              });

              const names = updateAssignedEmployees(new Set(selectedIds));
              const dashboardJob = loadedJobs.find(
                (record) => record.job_id === job.job_id,
              );

              if (
                dashboardJob &&
                currentUser?.role === "owner" &&
                (currentPage === "jobs" || currentPage === "dashboard")
              ) {
                dashboardJob.assigned_ids = selectedIds;
                dashboardJob.assigned_names = names;
                if (currentPage === "dashboard") {
                  renderDashboard(loadedJobs, true);
                } else {
                  renderRecordsTable(loadedJobs, "jobs", true);
                }
              }

              inactiveNotice.remove();
              feedback.textContent = "Assignments saved.";
            } catch (err) {
              assignError.textContent = err.message;
              assignError.hidden = false;
            } finally {
              saveBtn.disabled = false;
              employeeOptions.forEach((option) => {
                option.disabled = false;
              });
            }
          };
          form.addEventListener("submit", async (event) => {
            event.preventDefault();
            if (saveBtn.disabled) return;
            const selectedIds = employeeOptions
              .filter((option) => option.checked)
              .map((option) => Number(option.value));
            if (selectedIds.length === 0) {
              showInlineConfirm(assignConfirmBox, {
                message:
                  "No employees are selected. Are you sure you want to leave this job unassigned?",
                confirmLabel: "Yes, leave unassigned",
                onConfirm: () => commitAssignments(selectedIds),
              });
              return;
            }
            await commitAssignments(selectedIds);
          });
        })
        .catch((err) => {
          assignedEmployees.textContent = "Unavailable";
          assignStatus.textContent = "Could not load employees: " + err.message;
        });
    }

    details.hidden = false;
    details.focus();
  }

  function showCustomer(customer) {
    const details = $("job-details");
    const heading = node("h2", customer.first_name + " " + customer.last_name);
    const list = node("dl");
    [
      ["Email", customer.email],
      ["Phone", customer.phone],
    ].forEach(([label, value]) => list.append(node("dt", label), node("dd", value)));
    const address = [
      customer.street,
      customer.city,
      customer.state,
      customer.zip_code,
    ]
      .filter(Boolean)
      .join(", ");
    const addrDt = node("dt", "Address");
    const addrDd = document.createElement("dd");
    addrDd.textContent = address || "Not specified";
    if (address) {
      addrDd.append(" ", createMapLink(address, "View on Google Maps →"));
    }
    list.append(addrDt, addrDd);

    const actions = node("div", undefined, "job-actions detail-actions");
    const editBtn = node("button", "Edit customer", "secondary");
    editBtn.type = "button";
    editBtn.addEventListener("click", () => openCustomerEditor(customer));
    const backBtn = node("button", "← Back to customers", "secondary");
    backBtn.type = "button";
    backBtn.addEventListener("click", () => {
      details.hidden = true;
    });
    actions.append(editBtn, backBtn);

    $("customer-editor").hidden = true;
    details.replaceChildren(heading, list, actions);
    details.hidden = false;
    details.focus();
  }

  function refreshJobMapPreview() {
    updateMapPreview($("job-map-preview"), [
      $("job-service_street").value,
      $("job-service_city").value,
      $("job-service_state").value,
      $("job-service_zip_code").value,
    ]);
  }

  function refreshCustomerMapPreview() {
    updateMapPreview($("cust-map-preview"), [
      $("cust-street").value,
      $("cust-city").value,
      $("cust-state").value,
      $("cust-zip").value,
    ]);
  }

  function openCustomerEditor(customer = null, redirectedFromJob = false) {
    editingCustomerId = customer ? customer.customer_id : null;
    $("customer-form").reset();
    $("customer-error").hidden = true;
    $("customer-error").textContent = "";
    $("customer-form-title").textContent = customer ? "Edit customer" : "Add a customer";
    $("save-customer").textContent = customer ? "Save changes" : "Save customer";
    $("customer-redirect-notice").hidden = !redirectedFromJob;
    $("cust-phone-format").checked = true;
    if (customer) {
      $("cust-first-name").value = customer.first_name || "";
      $("cust-last-name").value = customer.last_name || "";
      $("cust-email").value = customer.email || "";
      $("cust-phone").value = customer.phone || "";
      $("cust-street").value = customer.street || "";
      $("cust-city").value = customer.city || "";
      $("cust-state").value = customer.state || "";
      $("cust-zip").value = customer.zip_code || "";
    }
    refreshCustomerMapPreview();
    $("job-details").hidden = true;
    $("customer-editor").hidden = false;
    $("cust-first-name").focus();
  }

  async function redirectToAddCustomer() {
    returnToJobAfterCustomer = true;
    await loadPage("customers");
    if (currentUser?.role === "owner" && currentPage === "customers") {
      openCustomerEditor(null, true);
    }
  }

  function updateJobSaveButtonLabel() {
    if (editingJobId) {
      $("save-job").textContent = "Save changes";
      return;
    }
    const hasDate = Boolean($("job-date").value.trim());
    $("save-job").textContent = hasDate
      ? "Save scheduled job"
      : "Save unscheduled job";
  }

  async function openJobEditor({ mode = "create", job = null, draft = null, preselectCustomerId = null } = {}) {
    const generation = viewGeneration;
    $("new-job").disabled = true;
    $("workspace-message").textContent = "Loading scheduling options…";
    try {
      const [customerRows, serviceRows, techRows] = await Promise.all([
        api("/customers"),
        api("/services"),
        api("/technicians").catch(() => []),
      ]);
      if (generation !== viewGeneration || currentUser?.role !== "owner") return;
      customers = customerRows;
      services = serviceRows;
      technicians = techRows || [];
      refreshCitySuggestions();

      if (mode === "create" && customers.length === 0) {
        $("workspace-message").textContent = "";
        await redirectToAddCustomer();
        return;
      }

      let assignedIds = [];
      if (mode === "edit" && job) {
        const assignments = await api("/jobs/" + job.job_id + "/assignments").catch(() => []);
        assignedIds = assignments.map((a) => a.technician_id);
      } else if (draft && Array.isArray(draft.technician_ids)) {
        assignedIds = draft.technician_ids;
      }

      editingJobId = mode === "edit" && job ? job.job_id : null;
      $("job-form").reset();
      $("job-form-title").textContent = editingJobId ? "Edit job" : "Create a job";
      $("delete-job").hidden = !editingJobId;

      const custSelect = $("job-customer");
      custSelect.replaceChildren(new Option("Choose an option", ""));
      customers.forEach((row) =>
        custSelect.add(new Option(row.first_name + " " + row.last_name, row.customer_id)),
      );

      if (mode === "edit" && job) {
        custSelect.value = String(job.customer_id);
        renderServiceOptions(job.service_id, job.service_id);
        $("job-title").value = job.title || "";
        $("job-description").value = job.description || "";
        const scheduledAt = job.scheduled_at ? new Date(job.scheduled_at) : null;
        if (scheduledAt && Number.isFinite(scheduledAt.getTime())) {
          $("job-date").value = formatDateInput(scheduledAt);
          populateTimeSelects($("job-hour"), $("job-minute"), $("job-ampm"), scheduledAt, true);
        } else {
          $("job-date").value = "";
          populateTimeSelects($("job-hour"), $("job-minute"), $("job-ampm"), null, true);
        }
        $("job-service_street").value = job.service_street || "";
        $("job-service_city").value = job.service_city || "";
        $("job-service_state").value = job.service_state || "";
        $("job-service_zip_code").value = job.service_zip_code || "";
        $("job-instructions").value = job.instructions || "";
      } else if (draft) {
        custSelect.value = draft.customer_id || "";
        renderServiceOptions(draft.service_id);
        $("job-title").value = draft.title || "";
        $("job-description").value = draft.description || "";
        $("job-date").value = draft.date || "";
        populateTimeSelects($("job-hour"), $("job-minute"), $("job-ampm"), null, true);
        if (draft.hour !== undefined) $("job-hour").value = draft.hour;
        if (draft.minute !== undefined) $("job-minute").value = draft.minute;
        if (draft.ampm) $("job-ampm").value = draft.ampm;
        $("job-service_street").value = draft.service_street || "";
        $("job-service_city").value = draft.service_city || "";
        $("job-service_state").value = draft.service_state || "";
        $("job-service_zip_code").value = draft.service_zip_code || "";
        $("job-instructions").value = draft.instructions || "";
      } else {
        renderServiceOptions();
        populateTimeSelects($("job-hour"), $("job-minute"), $("job-ampm"), null, true);
        if (preselectCustomerId) {
          custSelect.value = String(preselectCustomerId);
          const selectedCust = customers.find((c) => c.customer_id === preselectCustomerId);
          if (selectedCust) {
            $("job-service_street").value = selectedCust.street;
            $("job-service_city").value = selectedCust.city;
            $("job-service_state").value = selectedCust.state;
            $("job-service_zip_code").value = selectedCust.zip_code;
          }
        }
      }

      updateJobSaveButtonLabel();
      renderJobAssignCheckboxes(assignedIds);
      refreshJobMapPreview();
      hideInlineConfirm($("job-form-confirm"));
      setJobError("");
      $("schedule-zone").textContent =
        "Leave date and time blank for an unscheduled job. Scheduled times use your time zone: " +
        Intl.DateTimeFormat().resolvedOptions().timeZone;
      $("job-draft-banner").hidden = true;
      $("job-details").hidden = true;
      $("service-editor").hidden = true;
      $("job-editor").hidden = false;
      $("workspace-message").textContent = "";
      $("job-customer").focus();
    } catch (error) {
      if (generation === viewGeneration) $("workspace-message").textContent = error.message;
    } finally {
      $("new-job").disabled = false;
    }
  }

  $("new-job").addEventListener("click", async () => {
    const existingDraft = loadJobDraft();
    if (existingDraft) {
      const label =
        existingDraft.title && existingDraft.title.trim()
          ? ` ("${existingDraft.title.trim()}")`
          : "";
      $("job-draft-text").textContent =
        `You left an unfinished job draft${label}. Would you like to resume it or start a blank job?`;
      $("start-blank-draft").hidden = false;
      $("job-draft-banner").hidden = false;
      $("resume-job-draft").focus();
      return;
    }
    await openJobEditor({ mode: "create" });
  });

  $("resume-job-draft").addEventListener("click", async () => {
    const draft = loadJobDraft();
    if (!draft) {
      $("job-draft-banner").hidden = true;
      return;
    }
    await openJobEditor({ mode: "create", draft });
  });

  $("start-blank-draft").addEventListener("click", async () => {
    clearJobDraft();
    await openJobEditor({ mode: "create" });
  });

  $("discard-job-draft").addEventListener("click", () => {
    clearJobDraft();
  });

  $("job-customer").addEventListener("change", () => {
    const customer = customers.find(
      (c) => c.customer_id === Number($("job-customer").value),
    );
    if (!customer) return;
    for (const [field, source] of [
      ["street", "street"],
      ["city", "city"],
      ["state", "state"],
      ["zip_code", "zip_code"],
    ]) {
      $("job-service_" + field).value = customer[source];
    }
    refreshJobMapPreview();
    saveJobDraftFromForm();
  });

  ["job-service_street", "job-service_city", "job-service_state", "job-service_zip_code"].forEach(
    (id) => {
      $(id).addEventListener("input", refreshJobMapPreview);
    },
  );
  ["cust-street", "cust-city", "cust-state", "cust-zip"].forEach((id) => {
    $(id).addEventListener("input", refreshCustomerMapPreview);
  });

  $("job-date").addEventListener("change", () => {
    if ($("job-date").value && (!$("job-hour").value || !$("job-minute").value)) {
      if (!$("job-hour").value) $("job-hour").value = "9";
      if (!$("job-minute").value) $("job-minute").value = "00";
    }
    updateJobSaveButtonLabel();
  });

  $("clear-job-schedule").addEventListener("click", () => {
    $("job-date").value = "";
    $("job-hour").value = "";
    $("job-minute").value = "";
    $("job-ampm").value = "AM";
    updateJobSaveButtonLabel();
    saveJobDraftFromForm();
  });

  $("job-form").addEventListener("input", () => {
    hideInlineConfirm($("job-form-confirm"));
    saveJobDraftFromForm();
  });
  $("job-form").addEventListener("change", () => {
    hideInlineConfirm($("job-form-confirm"));
    saveJobDraftFromForm();
  });

  $("cust-phone").addEventListener("input", (event) => {
    if (!$("cust-phone-format").checked) return;
    if (event.inputType === "deleteContentBackward" || event.inputType === "deleteContentForward") {
      return;
    }
    $("cust-phone").value = formatPhoneNumber($("cust-phone").value);
  });
  $("cust-phone-format").addEventListener("change", () => {
    if ($("cust-phone-format").checked) {
      $("cust-phone").value = formatPhoneNumber($("cust-phone").value);
    }
  });

  $("cancel-job").addEventListener("click", () => {
    if (editingJobId === null) {
      clearJobDraft();
    }
    editingJobId = null;
    hideInlineConfirm($("job-form-confirm"));
    $("job-editor").hidden = true;
    $("new-job").focus();
  });

  $("delete-job").addEventListener("click", () => {
    if (!editingJobId) return;
    showInlineConfirm($("job-form-confirm"), {
      message: "Are you sure you want to delete this job? This action cannot be undone.",
      confirmLabel: "Yes, delete job",
      confirmClass: "danger",
      danger: true,
      onConfirm: async () => {
        $("delete-job").disabled = true;
        $("save-job").disabled = true;
        $("cancel-job").disabled = true;
        setJobError("");
        try {
          await api("/jobs/" + editingJobId, { method: "DELETE", body: "{}" });
          editingJobId = null;
          hideInlineConfirm($("job-form-confirm"));
          $("job-editor").hidden = true;
          $("job-details").hidden = true;
          $("job-form").reset();
          await loadPage(currentPage === "dashboard" ? "dashboard" : "jobs");
        } catch (error) {
          setJobError(error.message);
        } finally {
          $("delete-job").disabled = false;
          $("save-job").disabled = false;
          $("cancel-job").disabled = false;
        }
      },
    });
  });

  async function submitJobPayload(data, selectedTechIds, isEditing, generation) {
    hideInlineConfirm($("job-form-confirm"));
    $("save-job").disabled = true;
    $("cancel-job").disabled = true;
    $("delete-job").disabled = true;
    setJobError("");
    try {
      const savedJob = await api(
        isEditing ? "/jobs/" + editingJobId : "/jobs",
        {
          method: isEditing ? "PUT" : "POST",
          body: JSON.stringify(data),
        },
      );
      if (isEditing || selectedTechIds.length > 0) {
        await api("/jobs/" + savedJob.job_id + "/assignments", {
          method: "PUT",
          body: JSON.stringify({ technician_ids: selectedTechIds }),
        });
      }
      if (generation !== viewGeneration || !currentUser) return;
      if (!isEditing) clearJobDraft();
      editingJobId = null;
      const targetPage = currentPage === "dashboard" ? "dashboard" : "jobs";
      await loadPage(targetPage);
      if (currentUser && currentPage === targetPage) showJob(savedJob, !isEditing);
      $("job-form").reset();
    } catch (error) {
      if (generation === viewGeneration) setJobError(error.message);
    } finally {
      $("save-job").disabled = false;
      $("cancel-job").disabled = false;
      $("delete-job").disabled = false;
    }
  }

  $("job-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const generation = viewGeneration;
    const form = $("job-form");
    const raw = Object.fromEntries(new FormData(form));
    const data = {
      customer_id: Number(raw.customer_id),
      service_id: Number(raw.service_id),
      title: (raw.title || "").trim(),
      description: (raw.description || "").trim(),
      service_street: (raw.service_street || "").trim(),
      service_city: (raw.service_city || "").trim(),
      service_state: (raw.service_state || "").trim(),
      service_zip_code: (raw.service_zip_code || "").trim(),
      instructions: (raw.instructions || "").trim(),
    };
    const dateVal = (raw.date || "").trim();
    const hourVal = $("job-hour").value;
    const minVal = $("job-minute").value;
    const timeVal = readTime24($("job-hour"), $("job-minute"), $("job-ampm"));
    if (
      !data.customer_id ||
      !data.service_id ||
      !data.title ||
      !data.description ||
      !data.service_street ||
      !data.service_city ||
      !data.service_state ||
      !data.service_zip_code
    ) {
      setJobError("Fill out all required fields.");
      return;
    }
    if (dateVal) {
      if (!timeVal) {
        setJobError("Choose both a valid date and time, or click Clear schedule.");
        return;
      }
      const scheduled = localSchedule(dateVal, timeVal);
      if (!scheduled) {
        setJobError("Choose a valid local date and time.");
        return;
      }
      data.scheduled_at = scheduled.toISOString();
    } else if (hourVal || minVal) {
      setJobError(
        "Choose a date for the selected time, or click Clear schedule for an unscheduled job.",
      );
      return;
    } else {
      data.scheduled_at = null;
    }

    const selectedTechIds = Array.from(
      $("job-assign-list").querySelectorAll("input[type='checkbox']:checked"),
    ).map((cb) => Number(cb.value));

    const isEditing = editingJobId !== null;
    if (selectedTechIds.length === 0) {
      showInlineConfirm($("job-form-confirm"), {
        message:
          "No employees are assigned to this job. Are you sure you want to save without assigning an employee?",
        confirmLabel: "Yes, save unassigned",
        onConfirm: () => submitJobPayload(data, selectedTechIds, isEditing, generation),
      });
      return;
    }

    await submitJobPayload(data, selectedTechIds, isEditing, generation);
  });

  $("new-service-btn").addEventListener("click", () => {
    $("service-form").reset();
    $("service-error").hidden = true;
    $("service-error").textContent = "";
    $("service-editor").hidden = false;
    $("service-name").focus();
  });
  $("cancel-service").addEventListener("click", () => {
    $("service-editor").hidden = true;
    $("job-service").focus();
  });
  $("service-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData($("service-form")));
    for (const key of Object.keys(data)) data[key] = data[key].trim();
    data.base_price = Number(data.base_price).toFixed(2);
    $("save-service").disabled = true;
    $("service-error").hidden = true;
    $("service-error").textContent = "";
    try {
      const created = await api("/services", {
        method: "POST",
        body: JSON.stringify(data),
      });
      services.push(created);
      services.sort((a, b) => a.name.localeCompare(b.name));
      renderServiceOptions(created.service_id);
      $("service-editor").hidden = true;
      $("service-form").reset();
      $("job-service").value = String(created.service_id);
      saveJobDraftFromForm();
      $("job-title").focus();
    } catch (err) {
      $("service-error").textContent = err.message;
      $("service-error").hidden = false;
    } finally {
      $("save-service").disabled = false;
    }
  });

  $("new-customer").addEventListener("click", () => openCustomerEditor(null, false));
  $("cancel-customer").addEventListener("click", () => {
    editingCustomerId = null;
    returnToJobAfterCustomer = false;
    $("customer-redirect-notice").hidden = true;
    $("customer-editor").hidden = true;
    $("new-customer").focus();
  });
  $("customer-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const generation = viewGeneration;
    const data = Object.fromEntries(new FormData($("customer-form")));
    for (const key of Object.keys(data)) data[key] = data[key].trim();
    if ($("cust-phone-format").checked) {
      data.phone = formatPhoneNumber(data.phone);
    }
    const isEditing = editingCustomerId !== null;
    $("save-customer").disabled = true;
    $("customer-error").hidden = true;
    $("customer-error").textContent = "";
    try {
      const savedCustomer = await api(
        isEditing ? "/customers/" + editingCustomerId : "/customers",
        {
          method: isEditing ? "PUT" : "POST",
          body: JSON.stringify(data),
        },
      );
      if (generation !== viewGeneration || !currentUser) return;
      editingCustomerId = null;
      $("customer-editor").hidden = true;
      $("customer-redirect-notice").hidden = true;
      $("customer-form").reset();

      if (!isEditing && returnToJobAfterCustomer) {
        returnToJobAfterCustomer = false;
        await loadPage("jobs");
        if (currentUser?.role === "owner" && currentPage === "jobs") {
          await openJobEditor({
            mode: "create",
            preselectCustomerId: savedCustomer.customer_id,
          });
        }
        return;
      }

      await loadPage("customers");
      if (isEditing && currentPage === "customers") {
        showCustomer(savedCustomer);
      }
    } catch (err) {
      if (generation === viewGeneration) {
        $("customer-error").textContent = err.message;
        $("customer-error").hidden = false;
      }
    } finally {
      $("save-customer").disabled = false;
    }
  });

  $("new-employee").addEventListener("click", () => {
    $("employee-form").reset();
    $("employee-error").hidden = true;
    $("employee-error").textContent = "";
    $("employee-editor").hidden = false;
    $("administrator-editor").hidden = true;
    $("employee-first-name").focus();
  });
  $("cancel-employee").addEventListener("click", () => {
    $("employee-editor").hidden = true;
    $("new-employee").focus();
  });
  $("employee-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const generation = viewGeneration;
    const data = Object.fromEntries(new FormData($("employee-form")));
    for (const key of Object.keys(data))
      if (key !== "password") data[key] = data[key].trim();
    $("save-employee").disabled = true;
    $("employee-error").hidden = true;
    try {
      await api("/employees", {
        method: "POST",
        body: JSON.stringify(data),
      });
      if (generation !== viewGeneration || !currentUser) return;
      $("employee-form").reset();
      $("employee-editor").hidden = true;
      await loadPage("employees");
      $("workspace-message").textContent = "Employee account created.";
    } catch (error) {
      if (generation === viewGeneration) {
        $("employee-error").textContent = error.message;
        $("employee-error").hidden = false;
      }
    } finally {
      $("save-employee").disabled = false;
    }
  });
  $("new-administrator").addEventListener("click", () => {
    $("administrator-form").reset();
    $("administrator-error").hidden = true;
    $("administrator-error").textContent = "";
    $("administrator-editor").hidden = false;
    $("employee-editor").hidden = true;
    $("administrator-email").focus();
  });
  $("cancel-administrator").addEventListener("click", () => {
    $("administrator-editor").hidden = true;
    $("new-administrator").focus();
  });
  $("administrator-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const generation = viewGeneration;
    const data = Object.fromEntries(new FormData($("administrator-form")));
    for (const key of Object.keys(data))
      if (key !== "password") data[key] = data[key].trim();
    $("save-administrator").disabled = true;
    $("administrator-error").hidden = true;
    try {
      await api("/administrators", {
        method: "POST",
        body: JSON.stringify(data),
      });
      if (generation !== viewGeneration || !currentUser) return;
      $("administrator-form").reset();
      $("administrator-editor").hidden = true;
      $("workspace-message").textContent = "Administrator login created.";
    } catch (error) {
      if (generation === viewGeneration) {
        $("administrator-error").textContent = error.message;
        $("administrator-error").hidden = false;
      }
    } finally {
      $("save-administrator").disabled = false;
    }
  });
  $("toggle-password").addEventListener("click", () => {
    const visible = $("password").type === "password";
    $("password").type = visible ? "text" : "password";
    $("toggle-password").textContent = visible ? "Hide" : "Show";
    $("toggle-password").setAttribute("aria-pressed", String(visible));
  });
  $("login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    $("login-error").hidden = true;
    $("sign-in").disabled = true;
    $("sign-in").textContent = "Signing in…";
    try {
      const result = await api("/auth/login", {
        method: "POST",
        body: JSON.stringify({
          email: $("email").value,
          password: $("password").value,
        }),
      });
      $("password").value = "";
      showWorkspace(result.user);
    } catch (error) {
      $("login-error").textContent = error.message;
      $("login-error").hidden = false;
    } finally {
      $("sign-in").disabled = false;
      $("sign-in").textContent = "Sign in";
    }
  });
  $("invite-employee").addEventListener("click", () => {
    $("invite-form").reset();
    $("invite-form").hidden = false;
    $("invite-result").hidden = true;
    $("invite-error").hidden = true;
    $("invite-url").value = "";
    $("invite-status").textContent = "This link expires in 48 hours. Share it privately.";
    $("invite-dialog").showModal();
    $("invite-email").focus();
  });
  $("close-invite").addEventListener("click", () => $("invite-dialog").close());
  $("invite-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    $("generate-invite").disabled = true;
    $("invite-error").hidden = true;
    try {
      const result = await api("/auth/invites", {
        method: "POST",
        body: JSON.stringify({ email: $("invite-email").value }),
      });
      $("invite-url").value = new window.URL("/signup.html#invite=" + result.token, window.location.origin).href;
      $("invite-result").hidden = false;
      $("invite-form").hidden = true;
      $("copy-invite").focus();
    } catch (error) {
      $("invite-error").textContent = error.message;
      $("invite-error").hidden = false;
    } finally {
      $("generate-invite").disabled = false;
    }
  });
  $("copy-invite").addEventListener("click", async () => {
    try {
      await window.navigator.clipboard.writeText($("invite-url").value);
      $("invite-status").textContent = "Link copied. It expires in 48 hours.";
    } catch {
      $("invite-url").select();
      $("invite-status").textContent = "Copy the selected link and share it privately.";
    }
  });
  $("logout").addEventListener("click", async () => {
    try {
      await api("/auth/logout", { method: "POST", body: "{}" });
      showLogin();
      $("email").focus();
    } catch (error) {
      $("workspace-message").textContent = error.message;
    }
  });
  document.querySelectorAll("#jobs-filter-bar .filter-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      document
        .querySelectorAll("#jobs-filter-bar .filter-chip")
        .forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      currentJobStatusFilter = chip.dataset.status;
      if (currentPage === "jobs" && currentUser) {
        renderRecordsTable(loadedJobs, "jobs", currentUser.role === "owner");
      }
    });
  });

  $("jobs-sort").addEventListener("change", () => {
    currentJobsSort = $("jobs-sort").value || "priority";
    if (currentPage === "jobs" && currentUser) {
      renderRecordsTable(loadedJobs, "jobs", currentUser.role === "owner");
    }
  });

  document.querySelectorAll("#dashboard-filter-chips .dash-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      document
        .querySelectorAll("#dashboard-filter-chips .dash-chip")
        .forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      currentDashboardFilter = chip.dataset.category;
      if (currentPage === "dashboard" && currentUser) {
        renderDashboard(loadedJobs, currentUser.role === "owner");
      }
    });
  });

  $("dashboard-sort").addEventListener("change", () => {
    currentDashboardSort = $("dashboard-sort").value || "priority";
    if (currentPage === "dashboard" && currentUser) {
      renderDashboard(loadedJobs, currentUser.role === "owner");
    }
  });

  $("dashboard-refresh").addEventListener("click", () => {
    if (currentUser) loadPage("dashboard");
  });

  $("account-phone").addEventListener("input", (event) => {
    if (!$("account-phone-format").checked) return;
    if (
      event.inputType === "deleteContentBackward" ||
      event.inputType === "deleteContentForward"
    ) {
      return;
    }
    $("account-phone").value = formatPhoneNumber($("account-phone").value);
  });
  $("account-phone-format").addEventListener("change", () => {
    if ($("account-phone-format").checked) {
      $("account-phone").value = formatPhoneNumber($("account-phone").value);
    }
  });

  $("account-profile-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const generation = viewGeneration;
    const errEl = $("account-profile-error");
    const statusEl = $("account-profile-status");
    errEl.hidden = true;
    statusEl.hidden = true;
    const raw = Object.fromEntries(new FormData($("account-profile-form")));
    const payload = {
      first_name: (raw.first_name || "").trim(),
      last_name: (raw.last_name || "").trim(),
      phone: $("account-phone-format").checked
        ? formatPhoneNumber((raw.phone || "").trim())
        : (raw.phone || "").trim(),
    };
    $("save-account-profile").disabled = true;
    try {
      const updated = await api("/account", {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      if (generation !== viewGeneration || !currentUser) return;
      renderAccountOverview(updated);
      $("account-phone").value = updated.phone || "";
      statusEl.textContent = "Personal information updated.";
      statusEl.hidden = false;
    } catch (error) {
      if (generation === viewGeneration) {
        errEl.textContent = error.message;
        errEl.hidden = false;
      }
    } finally {
      $("save-account-profile").disabled = false;
    }
  });

  $("account-email-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const generation = viewGeneration;
    const errEl = $("account-email-error");
    const statusEl = $("account-email-status");
    errEl.hidden = true;
    statusEl.hidden = true;
    const email = $("account-email").value.trim().toLowerCase();
    const current_password = $("account-email-password").value;
    if (!email || !current_password) {
      errEl.textContent = "Enter your email address and current password.";
      errEl.hidden = false;
      return;
    }
    $("save-account-email").disabled = true;
    try {
      const updated = await api("/account", {
        method: "PATCH",
        body: JSON.stringify({ email, current_password }),
      });
      if (generation !== viewGeneration || !currentUser) return;
      currentUser.email = updated.email;
      $("user-email").textContent = updated.email;
      $("account-email").value = updated.email;
      $("account-email-password").value = "";
      renderAccountOverview(updated);
      statusEl.textContent = "Email address updated.";
      statusEl.hidden = false;
    } catch (error) {
      if (generation === viewGeneration) {
        errEl.textContent = error.message;
        errEl.hidden = false;
      }
    } finally {
      $("save-account-email").disabled = false;
    }
  });

  $("toggle-account-passwords").addEventListener("click", () => {
    const visible = $("account-new-password").type === "password";
    $("account-new-password").type = visible ? "text" : "password";
    $("account-confirm-password").type = visible ? "text" : "password";
    $("toggle-account-passwords").textContent = visible ? "Hide" : "Show";
    $("toggle-account-passwords").setAttribute("aria-pressed", String(visible));
  });

  $("account-password-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const generation = viewGeneration;
    const errEl = $("account-password-error");
    const statusEl = $("account-password-status");
    errEl.hidden = true;
    statusEl.hidden = true;
    const current_password = $("account-current-password").value;
    const new_password = $("account-new-password").value;
    const confirm_password = $("account-confirm-password").value;
    if (new_password !== confirm_password) {
      errEl.textContent = "New password and confirmation do not match.";
      errEl.hidden = false;
      return;
    }
    $("save-account-password").disabled = true;
    try {
      const result = await api("/account/password", {
        method: "PATCH",
        body: JSON.stringify({ current_password, new_password }),
      });
      if (generation !== viewGeneration || !currentUser) return;
      $("account-password-form").reset();
      statusEl.textContent = result?.message || "Password updated successfully.";
      statusEl.hidden = false;
    } catch (error) {
      if (generation === viewGeneration) {
        errEl.textContent = error.message;
        errEl.hidden = false;
      }
    } finally {
      $("save-account-password").disabled = false;
    }
  });

  $("help-search").addEventListener("input", () => {
    filterHelpCards($("help-search").value);
  });
  $("help-search-clear").addEventListener("click", () => {
    $("help-search").value = "";
    filterHelpCards("");
    $("help-search").focus();
  });

  populateAddressDatalists();
  setupAddressAutocomplete({
    streetInput: $("job-service_street"),
    cityInput: $("job-service_city"),
    stateInput: $("job-service_state"),
    zipInput: $("job-service_zip_code"),
    listEl: $("job-address-suggestions"),
    onFill: () => {
      refreshJobMapPreview();
      saveJobDraftFromForm();
    },
  });
  setupAddressAutocomplete({
    streetInput: $("cust-street"),
    cityInput: $("cust-city"),
    stateInput: $("cust-state"),
    zipInput: $("cust-zip"),
    listEl: $("cust-address-suggestions"),
    onFill: refreshCustomerMapPreview,
  });

  const THEME_STORAGE_KEY = "crewlink_theme";

  function applyTheme(theme) {
    const isDark = theme === "dark";
    document.documentElement.dataset.theme = isDark ? "dark" : "light";
    const toggle = $("theme-toggle");
    if (toggle) {
      toggle.setAttribute("aria-pressed", String(isDark));
      toggle.textContent = isDark ? "Light mode" : "Dark mode";
    }
  }

  function loadSavedTheme() {
    try {
      return window.localStorage.getItem(THEME_STORAGE_KEY) === "dark"
        ? "dark"
        : "light";
    } catch {
      return "light";
    }
  }

  $("theme-toggle").addEventListener("click", () => {
    const next =
      document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore storage restrictions.
    }
    applyTheme(next);
  });

  applyTheme(loadSavedTheme());

  $("dashboard-nav").addEventListener("click", () => {
    returnToJobAfterCustomer = false;
    loadPage("dashboard");
  });
  $("jobs-nav").addEventListener("click", () => {
    returnToJobAfterCustomer = false;
    loadPage("jobs");
  });
  $("customers-nav").addEventListener("click", () => {
    returnToJobAfterCustomer = false;
    loadPage("customers");
  });
  $("employees-nav").addEventListener("click", () => {
    returnToJobAfterCustomer = false;
    loadPage("employees");
  });
  $("account-nav").addEventListener("click", () => {
    returnToJobAfterCustomer = false;
    loadPage("account");
  });
  $("help-nav").addEventListener("click", () => {
    returnToJobAfterCustomer = false;
    loadPage("help");
  });
  api("/auth/me")
    .then((result) => showWorkspace(result.user))
    .catch(() => showLogin());
})();
