/* Same-origin frontend: session cookies stay HTTP-only; API enforces every role. */
(() => {
  const $ = (id) => document.getElementById(id);
  let currentUser;
  let currentPage = "jobs";
  let viewGeneration = 0;
  let customers = [];
  let services = [];
  let currentJobStatusFilter = "all";
  let loadedJobs = [];

  function renderServiceOptions(selectedId) {
    const select = $("job-service");
    select.replaceChildren(new Option("Choose an option", ""));
    services.forEach(row => {
      const opt = new Option(row.name, row.service_id);
      if (selectedId && row.service_id === selectedId) opt.selected = true;
      select.add(opt);
    });
    $("save-job").disabled = !customers.length || !services.length;
    $("job-error").textContent = !customers.length || !services.length ? "An existing customer and an active service are needed before scheduling a job." : "";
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
    loadedJobs = [];
    document.querySelectorAll(".filter-chip").forEach((c) =>
      c.classList.toggle("active", c.dataset.status === "all"),
    );
    $("jobs-filter-bar").hidden = true;
    $("job-editor").hidden = true;
    $("job-details").hidden = true;
    $("customer-editor").hidden = true;
    $("service-editor").hidden = true;
    $("job-form").reset();
    $("workspace-view").hidden = true;
    $("login-view").hidden = false;
    $("records").replaceChildren();
    $("password").value = "";
    document.title = "CrewLink · Sign in";
  }
  function showWorkspace(user) {
    viewGeneration++;
    currentUser = user;
    $("login-view").hidden = true;
    $("workspace-view").hidden = false;
    $("user-email").textContent = user.email;
    $("role-label").textContent = user.role === "owner" ? "Owner" : "Employee";
    $("customers-nav").hidden = user.role !== "owner";
    $("jobs-nav-label").textContent =
      user.role === "owner" ? "Jobs" : "My Jobs";
    document.title = "CrewLink · Workspace";
    loadPage("jobs");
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
  function renderRecordsTable(records, page, isOwner) {
    let displayRecords = records;
    if (page === "jobs" && currentJobStatusFilter !== "all") {
      displayRecords = records.filter(
        (r) => r.status === currentJobStatusFilter,
      );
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
        const viewBtn = node("button", "View", "secondary");
        viewBtn.type = "button";
        viewBtn.setAttribute(
          "aria-label",
          "View " + record.first_name + " " + record.last_name,
        );
        viewBtn.addEventListener("click", () => showCustomer(record));
        actionsTd.append(viewBtn);
        row.append(actionsTd);
      } else {
        const title = node("td");
        const detailsButton = node("button", record.title, "text-button");
        detailsButton.type = "button";
        detailsButton.addEventListener("click", () => showJob(record));
        title.append(detailsButton, node("span", record.description, "small"));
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
          node(
            "td",
            [record.service_street, record.service_city]
              .filter(Boolean)
              .join(", ") || "Not specified",
          ),
          node(
            "td",
            record.scheduled_at
              ? new Date(record.scheduled_at).toLocaleString()
              : "Not scheduled",
          ),
          assignedTd,
        );
        const status = node("td");
        status.append(
          node(
            "span",
            record.status.replaceAll("_", " "),
            "status " + record.status,
          ),
        );
        row.append(status);
        const actions = node("td");
        const buttons = node("div", undefined, "job-actions");
        const nextActions =
          record.status === "scheduled"
            ? [{ value: "in_progress", label: "Start" }]
            : record.status === "in_progress"
              ? [{ value: "completed", label: "Complete" }]
              : isOwner && record.status === "completed"
                ? [{ value: "in_progress", label: "Reopen" }]
                : [];
        nextActions.forEach(({ value, label }) => {
          const button = node("button", label, "secondary");
          button.type = "button";
          button.setAttribute("aria-label", label + " " + record.title);
          button.addEventListener("click", async () => {
            if (
              value === "completed" && !window.confirm("Are you sure you want to mark this job as completed?")
            ){
              return;
            }
            button.disabled = true;
            try {
              await api("/jobs/" + record.job_id, {
                method: "PATCH",
                body: JSON.stringify({ status: value }),
              });
              await loadPage("jobs");
            } catch (error) {
              $("workspace-message").textContent = error.message;
              button.disabled = false;
            }
          });
          buttons.append(button);
        });
        actions.append(buttons);
        row.append(actions);
      }
      body.append(row);
    });
    table.append(body);
    $("records").replaceChildren(table);
  }

  async function loadPage(page) {
    currentPage = page;
    $("job-editor").hidden = true;
    $("job-details").hidden = true;
    $("customer-editor").hidden = true;
    $("service-editor").hidden = true;
    $("jobs-filter-bar").hidden = page !== "jobs";
    $("new-job").hidden = page !== "jobs" || currentUser?.role !== "owner";
    $("new-customer").hidden =
      page !== "customers" || currentUser?.role !== "owner";
    const generation = ++viewGeneration;
    const isOwner = currentUser?.role === "owner";
    $("page-title").textContent =
      page === "customers" ? "Customers" : isOwner ? "Jobs" : "My Jobs";
    $("page-subtitle").textContent =
      page === "customers"
        ? "Your customer directory, all in one place."
        : isOwner
          ? "An overview of the work your crew has on the go."
          : "Your assigned work. Start a job or mark it complete.";
    $("jobs-nav").classList.toggle("active", page === "jobs");
    $("customers-nav").classList.toggle("active", page === "customers");
    $("records").replaceChildren();
    $("workspace-message").textContent = "Loading…";
    try {
      let records;
      if (page === "jobs") {
        if (isOwner) {
          const [jobRows, customerRows, techRows] = await Promise.all([
            api("/jobs"),
            api("/customers"),
            api("/technicians").catch(() => []),
          ]);
          customers = customerRows;
          const techMap = new Map(
            (techRows || []).map((t) => [t.technician_id, t]),
          );
          await Promise.all(
            jobRows.map(async (job) => {
              try {
                const assignments = await api(
                  "/jobs/" + job.job_id + "/assignments",
                );
                job.assigned_names = assignments
                  .map((a) => {
                    const tech = techMap.get(a.technician_id);
                    return tech
                      ? tech.first_name + " " + tech.last_name
                      : null;
                  })
                  .filter(Boolean);
              } catch {
                job.assigned_names = [];
              }
            }),
          );
          records = jobRows;
        } else {
          records = await api("/jobs");
          records.forEach((job) => {
            job.assigned_names = ["Assigned to you"];
          });
        }
      } else {
        records = await api("/" + page);
      }

      // Sort jobs by scheduled date/time, with unscheduled jobs at the end. Customers are sorted by last name. -jacobp823
      if (page === "jobs") {
        records.sort((a, b) => {
          if (!a.scheduled_at && !b.scheduled_at) return 0;
          if (!a.scheduled_at) return 1;
          if (!b.scheduled_at) return -1;
          return (
            new Date(a.scheduled_at).getTime() -
            new Date(b.scheduled_at).getTime()
          );
        });
        loadedJobs = records;
      }

      if (generation !== viewGeneration || currentPage !== page || !currentUser)
        return;
      $("workspace-message").textContent = "";
      renderRecordsTable(records, page, isOwner);
    } catch (error) {
      $("workspace-message").textContent = error.message;
    }
  }
  function showJob(job, saved = false) {
    const details = $("job-details");
    const isOwner = currentUser?.role === "owner";

    // Heading
    const heading = node("h2", saved ? "Job scheduled" : job.title);

    // Status + scheduled date row
    const meta = document.createElement("div");
    meta.className = "job-meta";
    meta.append(
      node("span", job.status.replaceAll("_", " "), "status " + job.status),
      node("span", job.scheduled_at ? new Date(job.scheduled_at).toLocaleString() : "Not scheduled", "muted")
    );

    // Detail list
    const customerRec = customers.find(c => c.customer_id === job.customer_id);
    const customerName = customerRec
      ? customerRec.first_name + " " + customerRec.last_name
      : "Customer #" + job.customer_id;

    const addressParts = [job.service_street, job.service_city, job.service_state, job.service_zip_code].filter(Boolean);
    const address = addressParts.join(", ");

    const list = node("dl");
    [
      ["Status", job.status.replaceAll("_", " ")],
      ["Job", job.title],
      ["Description", job.description],
      ["Customer", customerName],
      ["Instructions", job.instructions || "None"],
    ].forEach(([label, value]) => list.append(node("dt", label), node("dd", value)));

    // Location row with map link
    const locDt = node("dt", "Location");
    const locDd = document.createElement("dd");
    locDd.textContent = address || "Not specified";
    if (address) {
      const mapLink = document.createElement("a");
      mapLink.href = "https://maps.google.com/?q=" + encodeURIComponent(address);
      mapLink.target = "_blank";
      mapLink.rel = "noopener noreferrer";
      mapLink.textContent = "View map →";
      mapLink.className = "map-link";
      locDd.append(" ", mapLink);
    }
    list.append(locDt, locDd);

    // Status action buttons
    const actionRow = document.createElement("div");
    actionRow.className = "job-actions detail-actions";
    const nextActions =
      job.status === "scheduled"
        ? [{ value: "in_progress", label: "Start job" }]
        : job.status === "in_progress"
          ? [{ value: "completed", label: "Mark complete" }]
          : isOwner && job.status === "completed"
            ? [{ value: "in_progress", label: "Reopen" }]
            : [];
    nextActions.forEach(({ value, label }) => {
      const btn = node("button", label, "secondary");
      btn.type = "button";
      btn.addEventListener("click", async () => {
        if (value === "completed" && !window.confirm("Are you sure you want to mark this job as completed?")) {
          return;
        }
        btn.disabled = true;
        try {
          const updatedJob = await api("/jobs/" + job.job_id, {
            method: "PATCH",
            body: JSON.stringify({ status: value }),
          });
          await loadPage("jobs");
          showJob(updatedJob);
        } catch (err) {
          $("workspace-message").textContent = err.message;
          btn.disabled = false;
        }
      });
      actionRow.append(btn);
    });
    const backBtn = node("button", "← Back to jobs", "secondary");
    backBtn.type = "button";
    backBtn.addEventListener("click", () => {
      details.hidden = true;
    });
    actionRow.append(backBtn);
    let rescheduleForm;
    if (isOwner) {
      const rescheduleButton = node("button", "Reschedule job", "secondary");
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
        dateInput.value =
          scheduledAt.getFullYear().toString().padStart(4, "0") +
          "-" +
          (scheduledAt.getMonth() + 1).toString().padStart(2, "0") +
          "-" +
          scheduledAt.getDate().toString().padStart(2, "0");
      }
      dateField.append(dateLabel, dateInput);
      dateLabel.htmlFor = "reschedule-date-" + job.job_id;
      dateInput.id = dateLabel.htmlFor;

      const timeField = document.createElement("div");
      const timeLabel = node("label", "Time");
      const timeInput = document.createElement("input");
      timeInput.name = "time";
      timeInput.type = "time";
      timeInput.required = true;
      if (scheduledAt && Number.isFinite(scheduledAt.getTime())) {
        timeInput.value =
          scheduledAt.getHours().toString().padStart(2, "0") +
          ":" +
          scheduledAt.getMinutes().toString().padStart(2, "0");
      }
      timeField.append(timeLabel, timeInput);
      timeLabel.htmlFor = "reschedule-time-" + job.job_id;
      timeInput.id = timeLabel.htmlFor;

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
      rescheduleForm.addEventListener("submit", async event => {
        event.preventDefault();
        const scheduled = localSchedule(dateInput.value, timeInput.value);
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
          await loadPage("jobs");
          if (currentUser?.role === "owner" && currentPage === "jobs")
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

    details.replaceChildren(heading, meta, list, actionRow);
    if (rescheduleForm) details.append(rescheduleForm);

    // Assignment section — owner only
    if (isOwner) {
      const assignedEmployees = node("dd", "Loading…");
      list.append(node("dt", "Assigned employees"), assignedEmployees);
      const assignSection = document.createElement("section");
      assignSection.className = "assign-section";
      assignSection.append(node("h3", "Assign Employees"));
      const assignStatus = node("p", "Loading employees…", "muted");
      assignSection.append(assignStatus);
      details.append(assignSection);

      Promise.all([api("/technicians"), api("/jobs/" + job.job_id + "/assignments")])
        .then(([techs, assignments]) => {
          const assignedIds = new Set(assignments.map(a => a.technician_id));
          const updateAssignedEmployees = ids => {
            const names = techs
              .filter(tech => ids.has(tech.technician_id))
              .map(tech => tech.first_name + " " + tech.last_name + (tech.is_active ? "" : " (inactive)"));
            assignedEmployees.textContent = names.join(", ") || "Unassigned";
            return names;
          };
          updateAssignedEmployees(assignedIds);
          assignStatus.remove();

          const activeEmployees = techs.filter(tech => tech.is_active);
          if (!activeEmployees.length) {
            assignSection.append(node("p", "No active employees found.", "muted"));
          }
          const hasInactiveAssignment = techs.some(
            tech => !tech.is_active && assignedIds.has(tech.technician_id)
          );
          const inactiveNotice = node("p", "Saving removes inactive employees from this job.", "muted");
          if (hasInactiveAssignment) assignSection.append(inactiveNotice);
          if (!activeEmployees.length && !hasInactiveAssignment) return;

          const form = document.createElement("form");
          form.className = "assign-form";
          const employeeOptions = activeEmployees.map(tech => {
            const label = document.createElement("label");
            label.className = "assign-check";
            const checkbox = document.createElement("input");
            checkbox.type = "checkbox";
            checkbox.value = String(tech.technician_id);
            checkbox.checked = assignedIds.has(tech.technician_id);
            label.append(checkbox, document.createTextNode(tech.first_name + " " + tech.last_name));
            form.append(label);
            return checkbox;
          });
          const saveBtn = node("button", "Save assignments", "secondary assign-save");
          saveBtn.type = "submit";
          const assignError = node("p", "", "error");
          assignError.hidden = true;
          form.append(saveBtn, assignError);
          assignSection.append(form);

          const feedback = node("p", "", "muted");
          feedback.setAttribute("role", "status");
          form.append(feedback);
          form.addEventListener("change", () => { feedback.textContent = ""; });
          form.addEventListener("submit", async event => {
            event.preventDefault();
            if (saveBtn.disabled) return;
            const selectedIds = employeeOptions.filter(option => option.checked).map(option => Number(option.value));
            saveBtn.disabled = true;
            employeeOptions.forEach(option => { option.disabled = true; });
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

              if (dashboardJob && currentUser?.role === "owner" && currentPage === "jobs") {
                dashboardJob.assigned_names = names;
                renderRecordsTable(loadedJobs, "jobs", true);
              }

              inactiveNotice.remove();
              feedback.textContent = "Assignments saved.";
            } catch (err) {
              assignError.textContent = err.message;
              assignError.hidden = false;
            } finally {
              saveBtn.disabled = false;
              employeeOptions.forEach(option => { option.disabled = false; });
            }
          });
        })
        .catch(err => {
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
      ["Address", [customer.street, customer.city, customer.state, customer.zip_code].filter(Boolean).join(", ")],
    ].forEach(([label, value]) => list.append(node("dt", label), node("dd", value)));
    $("customer-editor").hidden = true;
    details.replaceChildren(heading, list);
    details.hidden = false;
    details.focus();
  }
  $("new-job").addEventListener("click", async () => {
    const generation = viewGeneration;
    $("new-job").disabled = true;
    $("workspace-message").textContent = "Loading scheduling options…";
    try {
      const [customerRows, serviceRows] = await Promise.all([api("/customers"), api("/services")]);
      if (generation !== viewGeneration || currentUser?.role !== "owner") return;
      customers = customerRows;
      services = serviceRows;
      $("job-form").reset();
      const custSelect = $("job-customer");
      custSelect.replaceChildren(new Option("Choose an option", ""));
      customers.forEach(row => custSelect.add(new Option(row.first_name + " " + row.last_name, row.customer_id)));
      renderServiceOptions();
      $("schedule-zone").textContent = "Date and time use your time zone: " + Intl.DateTimeFormat().resolvedOptions().timeZone;
      $("job-details").hidden = true;
      $("service-editor").hidden = true;
      $("job-editor").hidden = false;
      $("workspace-message").textContent = "";
      $("job-customer").focus();
    } catch (error) {
      if (generation === viewGeneration) $("workspace-message").textContent = error.message;
    } finally { $("new-job").disabled = false; }
  });
  $("job-customer").addEventListener("change", () => {
    const customer = customers.find(c => c.customer_id === Number($("job-customer").value));
    if (!customer) return;
    for (const [field, source] of [["street", "street"], ["city", "city"], ["state", "state"], ["zip_code", "zip_code"]])
      $("job-service_" + field).value = customer[source];
  });
  $("cancel-job").addEventListener("click", () => {
    $("job-editor").hidden = true;
    $("new-job").focus();
  });
  $("job-form").addEventListener("submit", async event => {
    event.preventDefault();
    const generation = viewGeneration;
    const form = $("job-form");
    const data = Object.fromEntries(new FormData(form));
    for (const key of Object.keys(data)) data[key] = data[key].trim();
    if (Object.entries(data).some(([key, value]) => key !== "instructions" && !value)) {
      $("job-error").textContent = "Fill out all required fields.";
      return;
    }
    const scheduled = localSchedule(data.date, data.time);
    if (!scheduled) {
      $("job-error").textContent = "Choose a valid local date and time.";
      return;
    }
    data.customer_id = Number(data.customer_id);
    data.service_id = Number(data.service_id);
    data.scheduled_at = scheduled.toISOString();
    delete data.date; delete data.time;
    $("save-job").disabled = true;
    $("cancel-job").disabled = true;
    $("job-error").textContent = "";
    try {
      const job = await api("/jobs", { method: "POST", body: JSON.stringify(data) });
      if (generation !== viewGeneration || !currentUser) return;
      await loadPage("jobs");
      if (currentUser && currentPage === "jobs") showJob(job, true);
      form.reset();
    } catch (error) {
      if (generation === viewGeneration) $("job-error").textContent = error.message;
    } finally {
      $("save-job").disabled = false;
      $("cancel-job").disabled = false;
    }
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
  $("service-form").addEventListener("submit", async event => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData($("service-form")));
    for (const key of Object.keys(data)) data[key] = data[key].trim();
    data.base_price = Number(data.base_price).toFixed(2);
    $("save-service").disabled = true;
    $("service-error").hidden = true;
    $("service-error").textContent = "";
    try {
      const created = await api("/services", { method: "POST", body: JSON.stringify(data) });
      services.push(created);
      services.sort((a, b) => a.name.localeCompare(b.name));
      renderServiceOptions(created.service_id);
      $("service-editor").hidden = true;
      $("service-form").reset();
      $("job-service").value = String(created.service_id);
      $("job-title").focus();
    } catch (err) {
      $("service-error").textContent = err.message;
      $("service-error").hidden = false;
    } finally {
      $("save-service").disabled = false;
    }
  });
  $("new-customer").addEventListener("click", () => {
    $("customer-form").reset();
    $("customer-error").hidden = true;
    $("customer-error").textContent = "";
    $("job-details").hidden = true;
    $("customer-editor").hidden = false;
    $("cust-first-name").focus();
  });
  $("cancel-customer").addEventListener("click", () => {
    $("customer-editor").hidden = true;
    $("new-customer").focus();
  });
  $("customer-form").addEventListener("submit", async event => {
    event.preventDefault();
    const generation = viewGeneration;
    const data = Object.fromEntries(new FormData($("customer-form")));
    for (const key of Object.keys(data)) data[key] = data[key].trim();
    $("save-customer").disabled = true;
    $("customer-error").hidden = true;
    $("customer-error").textContent = "";
    try {
      await api("/customers", { method: "POST", body: JSON.stringify(data) });
      if (generation !== viewGeneration || !currentUser) return;
      $("customer-editor").hidden = true;
      $("customer-form").reset();
      await loadPage("customers");
    } catch (err) {
      if (generation === viewGeneration) {
        $("customer-error").textContent = err.message;
        $("customer-error").hidden = false;
      }
    } finally {
      $("save-customer").disabled = false;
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
  $("logout").addEventListener("click", async () => {
    try {
      await api("/auth/logout", { method: "POST", body: "{}" });
      showLogin();
      $("email").focus();
    } catch (error) {
      $("workspace-message").textContent = error.message;
    }
  });
  document.querySelectorAll(".filter-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      document
        .querySelectorAll(".filter-chip")
        .forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      currentJobStatusFilter = chip.dataset.status;
      if (currentPage === "jobs" && currentUser) {
        renderRecordsTable(loadedJobs, "jobs", currentUser.role === "owner");
      }
    });
  });
  $("jobs-nav").addEventListener("click", () => loadPage("jobs"));
  $("customers-nav").addEventListener("click", () => loadPage("customers"));
  api("/auth/me")
    .then((result) => showWorkspace(result.user))
    .catch(() => showLogin());
})();
