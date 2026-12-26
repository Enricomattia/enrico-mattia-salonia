// Shared by the two diary editors. Personal keeps an identical offline copy.
function renderYearWrap(period) {
  const current = currentYear();
  const years = [...new Set(db.experiences.filter(e => e.status !== 'planned').map(datedYear).filter(Boolean))].sort().reverse();
  const past = years.filter(year => year !== current);
  const periods = $('insightPeriod');
  const periodButton = (value, label) =>
    `<button type="button" data-period="${value}" aria-pressed="${period === value}">${label}</button>`;
  periods.innerHTML = periodButton(current, current) + (past.length ? `
    <select aria-label="Other years" class="wrap-years">
      <option value="" disabled>Other years</option>
      ${past.map(year => `<option value="${year}">${year}</option>`).join('')}
    </select>` : '') + periodButton('all', 'All time');
  const select = periods.querySelector('select');
  if (select) {
    select.value = past.includes(period) ? period : '';
    select.classList.toggle('selected', Boolean(select.value));
    select.onchange = () => {
      insightPeriod = select.value;
      renderInsights();
      periods.querySelector('select').focus();
    };
  }

  const launch = $('yearWrap'), shelf = $('yearPicks'), dialog = $('yearWrapDialog');
  const year = period === 'all' ? years[0] : period;
  launch.hidden = !window.pathosCanEdit || !years.includes(year);
  shelf.hidden = true;
  shelf.replaceChildren();
  if (launch.hidden) {
    launch.onclick = null;
    launch.textContent = '';
    if (dialog.open) dialog.close();
    dialog.replaceChildren();
    return;
  }
  launch.textContent = `Your ${year} wrap →`;
  launch.onclick = () => openYearWrap(year);
  if (period === 'all') return;

  const picks = datedExperiences().filter(e => e.yearFavourite === true && datedYear(e) === year);
  if (!picks.length) return;
  shelf.hidden = false;
  shelf.innerHTML = `<div class="wrap-shelf-heading"><h3>Favourites of ${year}</h3>
    <button type="button" class="btn subtle">Edit picks</button></div>
    <div class="year-cover-list">${picks.map(e => {
      const work = workFor(e.workId);
      const label = esc(work.title + ', ' + dateLabel(experienceDate(e)));
      return `<button type="button" class="year-cover" data-exp="${esc(e.id)}" aria-label="Open ${label}" title="${label}">${coverHTML(work,'insight-cover',e)}</button>`;
    }).join('')}</div>`;
  shelf.querySelector('.btn').onclick = () => openYearWrap(year, true);
  bindExperienceClicks(shelf);
}

function openYearWrap(year, editPicks = false) {
  if (!window.pathosCanEdit || archiveBusy) return;
  const dialog = $('yearWrapDialog');
  const dated = datedExperiences();
  const entries = dated.filter(e => datedYear(e) === year);
  if (!entries.length) return;
  const works = new Map(db.works.map(work => [work.id, work]));
  const work = e => works.get(e.workId);
  const media = new Map(), months = new Map();
  for (const e of entries) {
    const medium = work(e).type;
    media.set(medium, (media.get(medium) || 0) + 1);
    const month = experienceDate(e).slice(0,7);
    if (!months.has(month)) months.set(month, []);
    months.get(month).push(e);
  }
  const [peak, busiest] = [...months].sort((a,b) => b[1].length - a[1].length)[0];
  const reviewed = busiest.find(e => e.review?.trim() && PathosReview.text(e.review));
  const seen = new Set(), returns = [];
  for (const e of dated.slice().reverse()) {
    if (datedYear(e) === year && (e.repeat || seen.has(e.workId))) returns.push(e);
    seen.add(e.workId);
  }
  returns.reverse();
  const mediaCounts = [...media].sort((a,b) => b[1] - a[1]).map(([type,n]) =>
    esc(countNoun(n, Object.hasOwn(MEDIA_NOUNS,type) ? MEDIA_NOUNS[type] : MEDIA_NOUNS.Other))).join(' · ');
  const count = list => countNoun(list.length, ['experience','experiences']);
  const pages = ['covers','month',...(returns.length ? ['returns'] : []),'picks'];
  let step = editPicks ? pages.length - 1 : 0;
  let medium = '', picksOnly = false;
  const isPick = e => e.yearFavourite === true;
  const covers = list => {
    // Sample across the whole period, including its first and last entries.
    const size = Math.min(12, list.length);
    return `<div class="wrap-mosaic${size <= 6 ? ' few' : ''}">${Array.from({length:size}, (_,i) => {
      const e = list[Math.round(i * (list.length - 1) / Math.max(1,size - 1))];
      return `<button type="button" data-exp="${esc(e.id)}" aria-label="Open ${esc(work(e).title)}, ${esc(dateLabel(experienceDate(e)))}">${coverHTML(work(e),'insight-cover',e)}</button>`;
    }).join('')}</div>`;
  };
  const row = (e, choose) => {
    const w = work(e), date = dateLabel(experienceDate(e)) || experienceDate(e);
    const action = choose ? `data-pick="${esc(e.id)}" aria-pressed="${isPick(e)}"` : `data-exp="${esc(e.id)}"`;
    return `<button type="button" class="wrap-row" ${action}>
      ${coverHTML(w,'insight-cover',e)}
      <span><strong>${esc(w.title)}</strong><small>${[date,w.type,e.venue || e.edition?.publisher,stars(e.rating)].filter(Boolean).map(esc).join(' · ')}</small></span>
      ${choose ? '<span aria-hidden="true" class="wrap-mark"></span>' : ''}
    </button>`;
  };
  dialog.innerHTML = `
    <div class="wrap-head"><span>Πathos &nbsp; / &nbsp; ${year}</span>
      <button type="button" class="icon-btn" aria-label="Close year wrap" autofocus>×</button></div>
    <div class="wrap-body" tabindex="-1"></div>
    <div class="wrap-foot">
      <button type="button" class="btn subtle" data-back>Back</button>
      <span aria-live="polite"></span>
      <button type="button" class="btn primary" data-next>Next</button>
    </div>`;
  const body = dialog.querySelector('.wrap-body');
  const back = dialog.querySelector('[data-back]'), next = dialog.querySelector('[data-next]');
  const progress = dialog.querySelector('.wrap-foot span');
  function renderChoices() {
    const list = body.querySelector('.wrap-list');
    const filtered = entries.filter(e => (!medium || work(e).type === medium) && (!picksOnly || isPick(e)));
    list.innerHTML = filtered.map(e => row(e,true)).join('') || '<p>No favourites in this selection.</p>';
    body.querySelector('[data-only]').textContent = 'Picks (' + entries.filter(isPick).length + ')';
  }
  function showStep() {
    const page = pages[step];
    dialog.dataset.page = page;
    progress.textContent = `${step + 1} / ${pages.length}`;
    back.disabled = step === 0;
    next.textContent = page === 'picks' ? 'Done' : pages[step + 1] === 'picks' ? 'Choose favourites' : 'Next';
    if (page === 'covers') {
      body.innerHTML = `<h2 id="wrapTitle">Your year in covers</h2>
        <div class="wrap-year">${year}</div>${covers(entries)}
        <p class="wrap-total">${count(entries)}</p><p>${mediaCounts}</p>`;
    } else if (page === 'month') {
      body.innerHTML = `<h2 id="wrapTitle">${esc(monthName(peak) || peak)}</h2>
        <p>${count(busiest)} · ${months.size === 1 ? year : 'Your busiest month'}</p>
        ${covers(busiest)}
        ${reviewed ? `<blockquote>${esc(PathosReview.text(reviewed.review))}</blockquote>
          <p>From your review of <i>${esc(work(reviewed).title)}</i></p>` : ''}`;
    } else if (page === 'returns') {
      body.innerHTML = `<h2 id="wrapTitle">What you came back to</h2>
        <div class="wrap-list">${returns.map(e => row(e,false)).join('')}</div>`;
    } else {
      body.innerHTML = `<h2 id="wrapTitle">Favourites of ${year}</h2>
        <p>These picks are private and separate from your Home favourites.</p>
        <div class="wrap-filters">
          <select aria-label="Filter by medium"><option value="">All media</option>
            ${[...media.keys()].map(type => `<option value="${esc(type)}">${esc(type)}</option>`).join('')}
          </select>
          <button type="button" class="media-chip-btn" data-only aria-pressed="${picksOnly}"></button>
        </div><div class="wrap-list"></div>`;
      const filter = body.querySelector('select');
      filter.value = medium;
      filter.onchange = () => { medium = filter.value; renderChoices(); };
      body.querySelector('[data-only]').onclick = event => {
        picksOnly = !picksOnly;
        event.currentTarget.setAttribute('aria-pressed',String(picksOnly));
        renderChoices();
      };
      renderChoices();
    }
    bindExperienceClicks(body);
    body.scrollTop = 0;
    if (dialog.open) body.focus({preventScroll:true});
  }
  body.onclick = event => {
    const button = event.target.closest('[data-pick]');
    if (!button || !window.pathosCanEdit || archiveBusy) return;
    const entry = entries.find(e => e.id === button.dataset.pick);
    if (!entry || !db.experiences.includes(entry) || datedYear(entry) !== year) return;
    if (isPick(entry)) delete entry.yearFavourite;
    else entry.yearFavourite = true;
    saveDb();
    if (picksOnly) {
      renderChoices();
      (body.querySelector('[data-pick]') || body.querySelector('[data-only]')).focus();
    } else {
      button.setAttribute('aria-pressed', String(isPick(entry)));
      body.querySelector('[data-only]').textContent = 'Picks (' + entries.filter(isPick).length + ')';
    }
  };
  dialog.querySelector('.wrap-head button').onclick = () => dialog.close();
  back.onclick = () => { step--; showStep(); };
  next.onclick = () => {
    if (step === pages.length - 1) dialog.close();
    else { step++; showStep(); }
  };
  dialog.onkeydown = event => {
    if (event.target.closest('select') || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'ArrowLeft') back.click();
    if (event.key === 'ArrowRight' && step < pages.length - 1) next.click();
  };
  let start;
  body.ontouchstart = event => { start = event.touches.length === 1 ? event.touches[0] : null; };
  body.ontouchend = event => {
    if (!start) return;
    const end = event.changedTouches[0], dx = end.clientX - start.clientX;
    if (Math.abs(dx) > Math.max(60, Math.abs(end.clientY - start.clientY) * 1.5)) {
      if (dx > 0) back.click();
      else if (step < pages.length - 1) next.click();
    }
    start = null;
  };
  showStep();
  dialog.showModal();
}
