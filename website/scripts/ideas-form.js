import { IDEA_LIMITS, cleanIdea, validateIdea } from "./idea-validation.js";

/** /ideas: validate, POST to /api/ideas, then swap the form for the thank-you panel. */
(function init() {
  const form = document.getElementById("ideas-form");
  const thanks = document.getElementById("ideas-thanks");
  const alertBox = document.getElementById("ideas-form-alert");
  const alertText = document.getElementById("ideas-form-alert-text");
  const submitBtn = document.getElementById("ideas-submit");
  const submitLabel = document.getElementById("ideas-submit-label");
  const anotherBtn = document.getElementById("ideas-another");
  if (!form || !thanks || !alertBox || !alertText || !submitBtn || !submitLabel) return;

  const FIELDS = ["name", "contact", "system", "problem"];
  const inputs = {};
  const errorEls = {};
  FIELDS.forEach(function (key) {
    inputs[key] = form.querySelector("#idea-" + key);
    errorEls[key] = form.querySelector("#idea-" + key + "-error");
  });
  const trap = form.querySelector("#idea-website");
  let busy = false;

  function readValues() {
    return cleanIdea({
      name: inputs.name.value,
      contact: inputs.contact.value,
      system: inputs.system.value,
      problem: inputs.problem.value,
    });
  }

  function setFieldError(key, message) {
    const input = inputs[key];
    const el = errorEls[key];
    if (!input || !el) return;
    if (message) {
      el.textContent = message;
      el.hidden = false;
      input.setAttribute("aria-invalid", "true");
    } else {
      el.textContent = "";
      el.hidden = true;
      input.removeAttribute("aria-invalid");
    }
  }

  function showErrors(errors) {
    let first = null;
    FIELDS.forEach(function (key) {
      setFieldError(key, errors[key] || "");
      if (errors[key] && !first) first = inputs[key];
    });
    return first;
  }

  function showAlert(message) {
    alertText.textContent = message;
    alertBox.hidden = false;
  }

  function hideAlert() {
    alertBox.hidden = true;
    alertText.textContent = "";
  }

  function setBusy(next) {
    busy = next;
    submitBtn.disabled = next;
    submitBtn.setAttribute("aria-busy", next ? "true" : "false");
    submitLabel.textContent = next ? "Sending…" : "Submit my idea";
  }

  function bindCounter(key) {
    const input = inputs[key];
    const counter = form.querySelector("#idea-" + key + "-count");
    if (!input || !counter) return;
    const max = IDEA_LIMITS[key].max;
    function update() {
      const len = input.value.length;
      counter.textContent = len.toLocaleString("en") + " / " + max.toLocaleString("en");
      counter.classList.toggle("is-over", len >= max);
    }
    input.addEventListener("input", update);
    form.addEventListener("reset", function () {
      window.setTimeout(update, 0);
    });
    update();
  }
  bindCounter("system");
  bindCounter("problem");

  // Re-check a field once its error is showing, so the message clears as soon as it is fixed.
  FIELDS.forEach(function (key) {
    inputs[key].addEventListener("input", function () {
      if (inputs[key].getAttribute("aria-invalid") !== "true") return;
      setFieldError(key, validateIdea(readValues())[key] || "");
    });
    inputs[key].addEventListener("blur", function () {
      if (!inputs[key].value.trim()) return;
      setFieldError(key, validateIdea(readValues())[key] || "");
    });
  });

  form.addEventListener("submit", async function (e) {
    e.preventDefault();
    if (busy) return;
    hideAlert();

    const idea = readValues();
    const firstInvalid = showErrors(validateIdea(idea));
    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }

    setBusy(true);
    let status = 0;
    let data = null;
    try {
      const res = await fetch("/api/ideas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.assign({}, idea, { website: trap ? trap.value : "" })),
      });
      status = res.status;
      data = await res.json().catch(function () {
        return null;
      });
    } catch {
      setBusy(false);
      showAlert("We could not reach the server. Check your connection and try again — your answers are still here.");
      return;
    }
    setBusy(false);

    if (status === 200 && data && data.ok) {
      form.hidden = true;
      thanks.hidden = false;
      thanks.focus();
      thanks.scrollIntoView({ block: "center", behavior: "auto" });
      return;
    }

    const serverFields = data && data.fields && typeof data.fields === "object" ? data.fields : {};
    const first = showErrors(serverFields);
    showAlert((data && typeof data.error === "string" && data.error) || "Something went wrong. Please try again.");
    if (first) first.focus();
  });

  if (anotherBtn) {
    anotherBtn.addEventListener("click", function () {
      // Keep name and contact so a second idea is quick to add.
      inputs.system.value = "";
      inputs.problem.value = "";
      ["system", "problem"].forEach(function (key) {
        inputs[key].dispatchEvent(new Event("input"));
      });
      showErrors({});
      hideAlert();
      thanks.hidden = true;
      form.hidden = false;
      inputs.system.focus();
    });
  }
})();
