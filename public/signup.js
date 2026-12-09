const form = document.querySelector("#signup-form");
const submit = document.querySelector("#signup-submit");
const errorMessage = document.querySelector("#signup-error");
const token = new window.URLSearchParams(window.location.hash.slice(1)).get("invite");

if (token !== null) {
  document.querySelector("#signup-headline").textContent = "Join your crew on CrewLink.";
  document.querySelector("#signup-summary").textContent = "Find your schedule, check job details, and update your progress.";
  document.querySelector("#signup-title").textContent = "Create your employee account";
  document.querySelector("#signup-description").textContent = "Use the email address where you received your invitation.";
  document.querySelector("#business-fields").hidden = true;
  document.querySelector("#business-name").disabled = true;
  document.querySelector("#employee-fields").hidden = false;
  document.querySelectorAll("#employee-fields input").forEach((input) => {
    input.disabled = false;
  });
  submit.textContent = "Join workspace";
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  errorMessage.hidden = true;
  submit.disabled = true;
  const fields = Object.fromEntries(new FormData(form));
  if (token !== null) fields.invite_token = token;
  try {
    const response = await fetch("/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(fields),
    });
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      throw new Error(result.error || "Could not create your account. Try again.");
    }
    if (token !== null) window.history.replaceState(null, "", window.location.pathname);
    form.reset();
    form.hidden = true;
    const finished = document.querySelector("#signup-finished");
    finished.hidden = false;
    finished.querySelector("a").focus();
  } catch (error) {
    errorMessage.textContent = error.message;
    errorMessage.hidden = false;
  } finally {
    submit.disabled = false;
  }
});
