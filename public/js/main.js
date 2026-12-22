(function () {
  'use strict';

  // Mobile navigation ------------------------------------------------------
  const toggle = document.querySelector('.nav-toggle');
  const nav = document.getElementById('site-nav');
  if (toggle && nav) {
    toggle.addEventListener('click', () => {
      const open = nav.classList.toggle('open');
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    });
  }

  // Mobile submenus
  document.querySelectorAll('.sub-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = btn.closest('.nav-item');
      const open = item.classList.toggle('open');
      btn.setAttribute('aria-expanded', String(open));
    });
  });

  // Reveal on scroll -------------------------------------------------------
  const reveals = document.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } });
    }, { threshold: 0.12 });
    reveals.forEach((el) => io.observe(el));
  } else {
    reveals.forEach((el) => el.classList.add('in'));
  }

  // Pre-select options from the URL (e.g. /book?type=inspection) ------------
  const params = new URLSearchParams(location.search);
  params.forEach((value, key) => {
    document.querySelectorAll(`[name="${CSS.escape(key)}"]`).forEach((el) => {
      if ((el.type === 'radio' || el.type === 'checkbox') && el.value === value) el.checked = true;
      else if (el.tagName === 'SELECT' && [...el.options].some((o) => o.value === value)) el.value = value;
    });
  });

  // Generic form submission ------------------------------------------------
  const icons = {
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
  };

  function serialize(form) {
    const data = {};
    new FormData(form).forEach((value, key) => {
      if (key in data) data[key] = [].concat(data[key], value);
      else data[key] = value;
    });
    return data;
  }

  function validate(form) {
    let firstInvalid = null;
    form.querySelectorAll('.field').forEach((f) => f.classList.remove('invalid'));
    form.querySelectorAll('[required]').forEach((el) => {
      let valid = el.checkValidity();
      if (el.type === 'radio') valid = !!form.querySelector(`[name="${el.name}"]:checked`);
      if (!valid) {
        const field = el.closest('.field');
        if (field) field.classList.add('invalid');
        if (!firstInvalid) firstInvalid = el;
      }
    });
    return firstInvalid;
  }

  document.querySelectorAll('form[data-form]').forEach((form) => {
    const status = form.querySelector('.form-status');
    const button = form.querySelector('button[type="submit"]');

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      status.className = 'form-status';
      const invalid = validate(form);
      if (invalid) {
        status.textContent = 'Please complete the highlighted required fields.';
        status.className = 'form-status show error';
        invalid.focus();
        return;
      }

      const original = button.innerHTML;
      button.disabled = true;
      button.textContent = 'Sending…';

      try {
        const payload = serialize(form);
        if (typeof form._beforeSubmit === 'function') form._beforeSubmit(payload);
        const res = await fetch(`/api/${form.dataset.form}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.ok) throw new Error(json.error || 'Something went wrong. Please try again or call us.');

        const success = document.createElement('div');
        success.className = 'form-success';
        success.setAttribute('role', 'status');
        success.innerHTML = `<div class="check">${icons.check}</div>
          <h2>${form.dataset.successTitle || 'Thank you!'}</h2>
          <p class="muted">${form.dataset.successText || 'We received your request and will be in touch within one business day.'}</p>
          <div>Your reference number</div><div class="ref"></div>
          <p class="small-print">Use this reference number and your email to check your request status anytime at <a href="/client-login">Client Login</a>.</p>
          <p><a class="btn btn-navy" href="/">Back to home</a></p>`;
        success.querySelector('.ref').textContent = json.reference;
        form.replaceWith(success);
        success.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } catch (err) {
        status.textContent = err.message;
        status.className = 'form-status show error';
        button.disabled = false;
        button.innerHTML = original;
        if (form.dataset.form === 'booking' && typeof form._refreshSlots === 'function') form._refreshSlots();
      }
    });
  });

  // Booking: date & time slots --------------------------------------------
  const bookingForm = document.querySelector('form[data-form="booking"]');
  if (bookingForm) {
    const dateInput = bookingForm.querySelector('#date');
    const slotsBox = bookingForm.querySelector('#slots');
    const pad = (n) => String(n).padStart(2, '0');
    const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const min = new Date(); min.setDate(min.getDate() + 1);
    const max = new Date(); max.setDate(max.getDate() + 90);
    dateInput.min = iso(min);
    dateInput.max = iso(max);

    const label = (t) => {
      const [h, m] = t.split(':').map(Number);
      const hr = ((h + 11) % 12) + 1;
      return `${hr}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`;
    };

    async function refreshSlots() {
      const value = dateInput.value;
      if (!value) { slotsBox.innerHTML = '<div class="slots-empty">Choose a date to see available times.</div>'; return; }
      const day = new Date(value + 'T12:00:00').getDay();
      if (day === 0) { slotsBox.innerHTML = '<div class="slots-empty">We don’t schedule appointments on Sundays — please pick another day.</div>'; return; }
      slotsBox.innerHTML = '<div class="slots-empty">Checking availability…</div>';
      try {
        const res = await fetch(`/api/availability?date=${encodeURIComponent(value)}`);
        const { slots } = await res.json();
        if (!slots.length) { slotsBox.innerHTML = '<div class="slots-empty">That date isn’t available. Please choose a date within the next 90 days.</div>'; return; }
        slotsBox.innerHTML = `<div class="slots">${slots.map((s) => `
          <label class="slot"><input type="radio" name="time" value="${s.time}" required ${s.available ? '' : 'disabled'}>
          <span>${label(s.time)}</span></label>`).join('')}</div>`;
        if (!slots.some((s) => s.available)) slotsBox.insertAdjacentHTML('beforeend', '<p class="hint mt-2">This day is fully booked — please try another date.</p>');
      } catch {
        slotsBox.innerHTML = '<div class="slots-empty">Couldn’t load availability. Please try again or call us.</div>';
      }
    }
    bookingForm._refreshSlots = refreshSlots;
    dateInput.addEventListener('change', refreshSlots);
    refreshSlots();
  }

  // Quote estimator ---------------------------------------------------------
  const quoteForm = document.querySelector('form[data-form="quote"]');
  if (quoteForm) {
    const money = (n) => '$' + (Math.round(n / 100) * 100).toLocaleString('en-US');

    // Base cost per sq ft (standard finish), and a minimum project cost.
    const PROJECTS = {
      kitchen: { name: 'Kitchen remodel', perSqft: 225, min: 18000, defaultSize: 150 },
      bathroom: { name: 'Bathroom remodel', perSqft: 300, min: 11000, defaultSize: 60 },
      'whole-home': { name: 'Whole-home renovation', perSqft: 95, min: 45000, defaultSize: 1500 },
      basement: { name: 'Basement finishing', perSqft: 65, min: 20000, defaultSize: 700 },
      addition: { name: 'Room addition', perSqft: 260, min: 50000, defaultSize: 300 },
      other: { name: 'Repairs / other', perSqft: 70, min: 2500, defaultSize: 100 },
    };
    const FINISH = { standard: { name: 'Standard', mult: 1 }, premium: { name: 'Premium', mult: 1.35 }, luxury: { name: 'Luxury', mult: 1.8 } };
    const SCOPE = { refresh: { name: 'Cosmetic refresh', mult: 0.6 }, full: { name: 'Full remodel', mult: 1 }, layout: { name: 'Layout change', mult: 1.25 } };
    const ADDONS = {
      permits: { name: 'Permits & inspections', cost: 1800 },
      design: { name: 'Design & drawings', cost: 2500 },
      plumbing: { name: 'Plumbing relocation', cost: 4500 },
      electrical: { name: 'Electrical upgrade', cost: 3800 },
      flooring: { name: 'New flooring', perSqft: 12 },
      demolition: { name: 'Demolition & haul-away', perSqft: 6 },
    };

    const sizeInput = quoteForm.querySelector('#size');
    const sizeOut = quoteForm.querySelector('#size-out');
    const out = {
      range: document.getElementById('est-range'),
      lines: document.getElementById('est-lines'),
      timeline: document.getElementById('est-timeline'),
    };
    let lastProject = null;

    function compute() {
      const fd = new FormData(quoteForm);
      const pKey = fd.get('projectType') || 'kitchen';
      const project = PROJECTS[pKey];
      if (pKey !== lastProject) { sizeInput.value = project.defaultSize; lastProject = pKey; }
      const size = Math.max(20, Number(sizeInput.value) || project.defaultSize);
      sizeOut.textContent = size.toLocaleString('en-US');
      const finish = FINISH[fd.get('finish')] || FINISH.standard;
      const scope = SCOPE[fd.get('scope')] || SCOPE.full;

      const base = Math.max(project.min * scope.mult, size * project.perSqft * scope.mult) * finish.mult;
      const lines = [[`${project.name} (${scope.name.toLowerCase()})`, base]];
      let total = base;
      fd.getAll('addons').forEach((key) => {
        const a = ADDONS[key];
        if (!a) return;
        const cost = a.cost || a.perSqft * size;
        lines.push([a.name, cost]);
        total += cost;
      });
      const low = total * 0.9;
      const high = total * 1.15;
      const weeks = Math.max(1, Math.round((total / 9000) * (scope.mult < 1 ? 0.7 : 1)));
      const timeline = weeks <= 2 ? '1–2 weeks' : `${Math.max(1, weeks - 1)}–${weeks + 2} weeks`;

      out.range.textContent = `${money(low)} – ${money(high)}`;
      out.lines.innerHTML = '';
      lines.forEach(([name, cost]) => {
        const dt = document.createElement('dt'); dt.textContent = name;
        const dd = document.createElement('dd'); dd.textContent = money(cost);
        out.lines.append(dt, dd);
      });
      const dt = document.createElement('dt'); dt.textContent = 'Finish level';
      const dd = document.createElement('dd'); dd.textContent = finish.name;
      out.lines.append(dt, dd);
      out.timeline.textContent = timeline;

      return { low, high, timeline };
    }

    quoteForm.addEventListener('input', compute);
    quoteForm.addEventListener('change', compute);
    quoteForm._beforeSubmit = (payload) => {
      const r = compute();
      payload.estimateRange = `${money(r.low)} – ${money(r.high)}`;
      payload.estimatedTimeline = r.timeline;
      payload.size = sizeInput.value;
    };
    const printBtn = document.getElementById('print-estimate');
    if (printBtn) printBtn.addEventListener('click', () => window.print());
    compute();
  }
})();
