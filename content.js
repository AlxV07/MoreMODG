const STORAGE_KEYS = { home: 'modgHome', data: 'modgData', enabled: 'modgEnabled' };
const START_CALENDAR_WEEK = 36;
const MAX_MODG_WEEK = 32;
const LOG_PREFIX = '[MoreMODG]';
let homeSelectionHandled = false;

function debug(message, details) {
  if (details === undefined) console.info(`${LOG_PREFIX} ${message}`);
  else console.info(`${LOG_PREFIX} ${message}`, details);
}

function debugError(message, error) {
  console.error(`${LOG_PREFIX} ${message}`, error);
}

function studentHomePath(url = location.href) {
  const parsed = new URL(url);
  const match = parsed.pathname.match(/^\/students\/([^/]+)\/?$/);
  return match ? `${parsed.origin}/students/${match[1]}` : null;
}

function absoluteUrl(path) { return new URL(path, location.origin).href; }

function cleanText(value) { return value.replace(/\s+/g, ' ').trim(); }

function matchingTitle(value) {
  return cleanText(value).toLowerCase().replace(/\bsyllabus\b|\(ls\)/g, '').replace(/[^a-z0-9]/g, '');
}

function homePanel(title) {
  return [...document.querySelectorAll('.tw-panel h2')]
    .find((heading) => cleanText(heading.textContent) === title)?.closest('.tw-panel');
}

function courseScheduleData() {
  const coursesPanel = homePanel('Courses');
  const schedulePanel = homePanel('Teacher Support Schedule');
  if (!coursesPanel) return { courses: [], schedulePanel };
  const courses = [...coursesPanel.querySelectorAll('a[href^="/courses/"]')].map((link) => {
    const row = link.closest('.moremodg-course-row') || link;
    const title = cleanText(row.querySelector('.font-semibold')?.textContent || '');
    const enrollments = [...row.querySelectorAll('[id^="course-enrollments-"] tbody tr')];
    const classNames = enrollments.filter((entry) => cleanText(entry.cells[0]?.textContent || '') === 'Class')
      .map((entry) => cleanText(entry.cells[1]?.textContent || ''));
    const titles = [title, ...enrollments.map((entry) => cleanText(entry.cells[1]?.textContent || ''))];
    return { row, title, titles, classNames, meetings: [] };
  });
  schedulePanel?.querySelectorAll('li').forEach((item) => {
    const link = item.querySelector('a[href]');
    if (!link) return;
    const name = cleanText(link.textContent);
    const matches = courses.filter((course) => course.classNames.some((title) => matchingTitle(title) === matchingTitle(name)));
    if (matches.length !== 1) return;
    const course = matches[0];
    const dates = [...item.querySelectorAll('[data-iso]')].map((span) => new Date(span.dataset.iso))
      .filter((date) => !Number.isNaN(date.getTime())).sort((a, b) => a - b);
    course.meetings.push({ item, name, href: link.href, dates });
  });
  // After merging, retain the live DOM references without storing meeting credentials.
  return { courses, schedulePanel };
}

function syllabusCourse(syllabus, courses) {
  const title = matchingTitle(syllabus.title);
  const matches = courses.filter((course) => course.titles.some((name) => matchingTitle(name) === title));
  return matches.length === 1 ? matches[0] : null;
}

function syllabusStartDay(syllabus, courses) {
  const course = syllabusCourse(syllabus, courses);
  if (!course) return null;
  const dates = course.meetings.flatMap((meeting) => meeting.dates).sort((a, b) => a - b);
  return dates.length ? dates[0].getDay() || 7 : null;
}

// Calendar positions are relative to Monday of MODG Week 1. Day 1 is the
// meeting weekday; subsequent syllabus days skip weekends and may cross weeks.
function assignmentCalendarDay(week, day, startDay = 1) {
  let position = (week - 1) * 7 + startDay - 1;
  for (let index = 1; index < day; index++) {
    position++;
    while (position % 7 === 5 || position % 7 === 6) position++;
  }
  return position;
}

function hasAssignmentContent(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  const text = cleanText(template.content.textContent || '').replace(/\u200b/g, '');
  return Boolean(template.content.querySelector('img, video, audio, a[href], table')
    || (text && !/^(?:no assignment(?: listed)?\.?|syllabus blank)$/i.test(text)));
}

function latestAssignment(syllabus, week, calendarDay, startDay = 1) {
  const selected = (week - 1) * 7 + calendarDay - 1;
  let latest = null;
  let latestPosition = -Infinity;
  for (const assignment of syllabus.weeks) {
    const position = assignmentCalendarDay(assignment.week, assignment.day, startDay);
    if (position > selected || selected - position > 7 || position <= latestPosition) continue;
    if (!(assignment.hasContent ?? hasAssignmentContent(assignment.html))) continue;
    latest = assignment;
    latestPosition = position;
  }
  return latest;
}

let currentCourses = [];

function makeCourseRowClickable(course) {
  const original = course.row;
  if (original.tagName !== 'A') return;
  const title = original.querySelector('.font-semibold');
  if (!title) return;

  const row = document.createElement('div');
  row.className = `${original.className} moremodg-course-row`;
  row.style.cursor = 'pointer';
  row.append(...original.childNodes);
  original.replaceWith(row);
  course.row = row;

  const link = document.createElement('a');
  link.href = original.getAttribute('href');
  link.style.color = 'inherit';
  link.style.textDecoration = 'none';
  link.append(...title.childNodes);
  title.append(link);

  // Let enrollment details and embedded controls handle their own clicks.
  const controls = 'a, button, input, select, textarea, label, summary, [role="button"], [id^="course-enrollments-"]';
  function openCourse(event) {
    if (event.defaultPrevented || event.button > 1 || event.target.closest(controls)) return;
    if (event.button === 1 || event.ctrlKey || event.metaKey) {
      event.preventDefault();
      window.open(link.href, '_blank', 'noopener,noreferrer');
    } else {
      link.click();
    }
  }
  row.addEventListener('click', openCourse);
  row.addEventListener('auxclick', openCourse);
}

function enhanceHomeCourses() {
  if (currentCourses.length && currentCourses.every((course) => course.row.isConnected)) return;
  const { courses, schedulePanel } = courseScheduleData();
  currentCourses = courses;
  if (!schedulePanel) return;
  let unmatched = false;
  [...schedulePanel.querySelectorAll('li')].forEach((item) => {
    const course = courses.find((entry) => entry.meetings.some((meeting) => meeting.item === item));
    if (!course) { unmatched = true; return; }
    const meeting = course.meetings.find((entry) => entry.item === item);
    const grid = course.row.firstElementChild;
    const actions = grid?.lastElementChild;
    if (!actions) { unmatched = true; return; }
    const meetingUrl = new URL(meeting.href, location.href);
    if (!/^https?:$/.test(meetingUrl.protocol)) { unmatched = true; return; }
    makeCourseRowClickable(course);

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-sm btn-white';
    const icon = meeting.item.querySelector('a svg')?.cloneNode(true);
    if (icon) {
      icon.setAttribute('class', 'h-5 w-5 text-gray-400 hover:text-gray-500');
      icon.setAttribute('aria-hidden', 'true');
      icon.setAttribute('focusable', 'false');
      button.append(icon);
    } else {
      // The portal normally supplies its own Font Awesome SVG.
      const fallback = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      fallback.setAttribute('viewBox', '0 0 24 24');
      fallback.setAttribute('class', 'h-5 w-5 text-gray-400 hover:text-gray-500');
      fallback.setAttribute('fill', 'none');
      fallback.setAttribute('stroke', 'currentColor');
      fallback.setAttribute('stroke-width', '2');
      fallback.setAttribute('aria-hidden', 'true');
      fallback.innerHTML = '<path d="M3 14v-2a9 9 0 0 1 18 0v2M3 13h4v8H3zM17 13h4v8h-4z"/>';
      button.append(fallback);
    }
    button.dataset.moremodgJoinClass = 'true';
    button.title = `Go to Class: ${meeting.name}`;
    button.setAttribute('aria-label', `Go to Class: ${meeting.name} (opens in a new tab)`);
    button.addEventListener('click', () => window.open(meetingUrl.href, '_blank', 'noopener,noreferrer'));
    actions.classList.remove('flex-wrap');
    actions.classList.add('flex-nowrap');
    grid.style.gridTemplateColumns = 'minmax(0, 1fr) auto auto';
    grid.firstElementChild.classList.remove('col-span-2');
    grid.querySelector('.whitespace-nowrap')?.classList.remove('whitespace-nowrap');
    actions.append(button);
    // Preserve the original Upcoming block and its timestamp formatting. It
    // moves into the matching syllabus when rendered; until then keep it here.
    // Teacher/grader summaries are already available in the enrollment dropdown.
    const upcomingLabel = [...item.querySelectorAll('div')]
      .find((node) => cleanText(node.textContent) === 'Upcoming');
    meeting.upcoming = upcomingLabel?.parentElement || null;
    if (meeting.upcoming) course.row.append(meeting.upcoming);
    item.remove();
    // Keep the existing teacher and assessment controls functional.
  });
  if (!unmatched && !schedulePanel.querySelector('li')) schedulePanel.hidden = true;
}

function safeAssignmentHTML(source, baseUrl) {
  const template = document.createElement('template');
  template.innerHTML = source;
  template.content.querySelectorAll('script, style, iframe, object, embed, form').forEach((node) => node.remove());
  template.content.querySelectorAll('*').forEach((node) => {
    [...node.attributes].forEach((attribute) => {
      if (/^on/i.test(attribute.name) || attribute.name === 'srcdoc') node.removeAttribute(attribute.name);
    });
    if (node.matches('a[href]')) {
      const href = new URL(node.getAttribute('href'), baseUrl);
      if (!/^https?:$/.test(href.protocol)) node.removeAttribute('href');
      else { node.href = href.href; node.target = '_blank'; node.rel = 'noopener noreferrer'; }
    }
  });
  return template.innerHTML;
}

function parseSyllabusIndex(html, url) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const results = [];
  const seen = new Set();
  const add = (title, href) => {
    const absolute = new URL(href, url).href;
    if (seen.has(absolute)) return;
    seen.add(absolute);
    results.push({ title: cleanText(title || 'Syllabus'), url: absolute });
  };
  doc.querySelectorAll('#syllabi-table tbody tr').forEach((row) => {
    const link = row.querySelector('a[href^="/syllabi/"], a[href^="/customsyllabi/"]');
    if (link) add(row.cells[0]?.textContent || 'Syllabus', link.getAttribute('href'));
  });

  // DataTables may render the table only after the page scripts run 
  // the embedded array is the site's own source data and works as a fallback
  if (!results.length) {
    const year = doc.documentElement.innerHTML.match(/(?:var|let|const)\s+year\s*=\s*["']([^"']+)["']/)?.[1];
    const match = doc.documentElement.innerHTML.match(/(?:var|let|const)\s+syllabi\s*=\s*(\[[\s\S]*?\]);/);
    if (match) {
      try {
        JSON.parse(match[1]).forEach((item) => {
          const href = item.SyllabusType === 'custom'
            ? `/customsyllabi/${item.SyllabusID}/assignments?xsection=students&xid=${item.StudentYearID}`
            : `/syllabi/${item.SyllabusID}/${year || ''}`;
          add(item.Title, href);
        });
        debug('Used embedded syllabi data fallback.', { count: results.length });
      } catch (error) {
        debugError('Could not parse embedded syllabi data.', error);
      }
    }
  }
  debug('Parsed syllabus index.', { tableRows: doc.querySelectorAll('#syllabi-table tbody tr').length, links: results.length, url });
  return results;
}

function parseSyllabus(html, url, title) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const blocks = [];
  doc.querySelectorAll('.assignment-panel').forEach((panel) => {
    const heading = cleanText(panel.querySelector('h2')?.textContent || '');
    const match = heading.match(/Week\s+(\d+)\s*,\s*Day\s+(\d+)/i);
    if (!match) return;
    const content = panel.querySelector('.prose');
    blocks.push({
      week: Number(match[1]),
      day: Number(match[2]),
      heading,
      html: safeAssignmentHTML(content?.innerHTML || '<p>No assignment listed.</p>', url),
      hasContent: hasAssignmentContent(content?.innerHTML || '')
    });
  });
  if (!blocks.length) throw new Error(`No week/day assignments found for ${title}.`);
  return { title, url, weeks: blocks };
}

async function collectData() {
  const home = studentHomePath();
  if (!home) throw new Error('Open a student home page matching /students/{studentId}.');
  const indexUrl = new URL(`${new URL(home).pathname}/syllabi`, location.origin).href;
  debug('Starting setup.', { page: location.href, home, indexUrl });
  const indexResponse = await fetch(indexUrl, { credentials: 'include' });
  debug('Syllabi index response.', { status: indexResponse.status, ok: indexResponse.ok });
  if (!indexResponse.ok) throw new Error(`Could not load the syllabi page (${indexResponse.status}).`);
  const syllabi = parseSyllabusIndex(await indexResponse.text(), indexUrl);
  if (!syllabi.length) throw new Error('No syllabus links were found.');

  const parsed = [];
  const failures = [];
  for (const syllabus of syllabi) {
    try {
      debug('Fetching syllabus.', syllabus);
      const response = await fetch(syllabus.url, { credentials: 'include' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const parsedSyllabus = parseSyllabus(await response.text(), syllabus.url, syllabus.title);
      debug('Parsed syllabus.', { title: syllabus.title, blocks: parsedSyllabus.weeks.length });
      parsed.push(parsedSyllabus);
    } catch (error) {
      debugError(`Failed syllabus: ${syllabus.title}`, error);
      failures.push(`${syllabus.title}: ${error.message}`);
    }
  }
  if (!parsed.length) throw new Error('No syllabi could be read.');
  if (failures.length) throw new Error(`Setup stopped; ${failures.length} syllabus(es) failed: ${failures.join('; ')}`);
  return { version: 1, savedAt: new Date().toISOString(), syllabi: parsed };
}

async function setup() {
  try {
    const data = await collectData();
    await chrome.storage.local.set({ [STORAGE_KEYS.home]: studentHomePath(), [STORAGE_KEYS.data]: data, [STORAGE_KEYS.enabled]: true });
    debug('Setup saved successfully.', { syllabi: data.syllabi.length });
    renderPanel(data);
    return { ok: true, count: data.syllabi.length };
  } catch (error) {
    debugError('Setup failed. Existing saved data was not changed.', error);
    throw error;
  }
}

const DAY_MS = 86400000;

function localDateKey(date = new Date()) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

function schoolYearStart(date) {
  function firstMonday(year) {
    const jan4 = Date.UTC(year, 0, 4);
    const isoWeekOne = jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * DAY_MS;
    return isoWeekOne + (START_CALENDAR_WEEK - 1) * 7 * DAY_MS;
  }
  const year = new Date(date).getUTCFullYear();
  const start = firstMonday(year);
  return date < start ? firstMonday(year - 1) : start;
}

// Portal break dates for 2026–27, including both endpoints.
const SCHOOL_BREAKS = [
  ['2026-11-23', '2026-11-29'],
  ['2026-12-21', '2027-01-10'],
  ['2027-03-25', '2027-03-31']
].map(([first, last]) => [Date.parse(first), Date.parse(last)]);

function schoolDay(date) {
  const weekday = new Date(date).getUTCDay();
  if (!weekday || weekday === 6) return false;
  return !SCHOOL_BREAKS.some(([first, last]) => date >= first && date <= last);
}

function schoolDaysBetween(from, to) {
  if (from > to) return -schoolDaysBetween(to, from);
  let count = 0;
  for (let date = from + DAY_MS; date <= to; date += DAY_MS) {
    if (schoolDay(date)) count++;
  }
  return count;
}

function todayPosition(today = Date.parse(localDateKey())) {
  while (!schoolDay(today)) today -= DAY_MS;
  const start = schoolYearStart(today);
  return { index: Math.max(0, schoolDaysBetween(start - DAY_MS, today) - 1), date: today };
}

function defaultModgWeek() {
  return Math.min(MAX_MODG_WEEK, 1 + Math.floor(todayPosition().index / 5));
}

function defaultModgDay() {
  return new Date(todayPosition().date).getUTCDay();
}

function progressKey(title) {
  const student = location.pathname.split('/')[2];
  return `moremodg-progress/${student}/${cleanText(title)}`;
}

function savedProgress(title, date) {
  if (/\(LS\)/i.test(title)) return null;
  const raw = localStorage.getItem(progressKey(title));
  if (!raw) return null;
  const [index, anchor] = raw.split('/').map(Number);
  return Number.isInteger(index) && Number.isFinite(anchor)
    ? index + schoolDaysBetween(anchor, date) : null;
}

function visibilityKey(title) {
  return `moremodg-visible/${location.pathname.split('/')[2]}/${cleanText(title)}`;
}

function enhanceWeeklyList() {
  if (!/^\/students\/[^/]+\/weeklylist\/?$/.test(location.pathname)) return;
  // Assignment List entries are draggable too. Only progress panels have course controls.
  const progressRow = '#app .tw-panel[data-draggable]:has(input[id^="visible-checkbox-"])';
  const rows = () => [...document.querySelectorAll(progressRow)];
  const picker = () => document.querySelector('#app input.flatpickr-input');
  const observedVisibility = new WeakMap();
  function syncVisibility(row, title) {
    const checkbox = row.querySelector('input[id^="visible-checkbox-"]');
    if (!checkbox || observedVisibility.get(checkbox) === checkbox.checked) return;
    observedVisibility.set(checkbox, checkbox.checked);
    const key = visibilityKey(title);
    if (checkbox.checked) localStorage.removeItem(key);
    else localStorage.setItem(key, 'hidden');
  }
  function coursePosition(row, index) {
    const [week, day] = row.querySelectorAll('select');
    if (!week?.options.length || !day) return null;
    const lastWeek = Math.max(...Array.from(week.options, option => Number(option.value)));
    index = Math.max(0, Math.min(index, lastWeek * 5 - 1));
    return [[week, String(1 + Math.floor(index / 5))], [day, String(1 + index % 5)]];
  }
  function setField(field, value) {
    if (field.value === value) return;
    field.value = value;
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function refresh() {
    const list = rows();
    const input = picker();
    const actions = document.getElementById('moremodg-progress-actions');
    const activeTab = document.querySelector('#app #tabs-nav a.active');
    const showButton = list.length && (!activeTab || cleanText(activeTab.textContent) === 'Syllabi Progress');
    if (actions) actions.hidden = !showButton;
    if (!showButton || !input) return;
    const selectedDate = Date.parse(input.value);
    if (!Number.isFinite(selectedDate)) return;
    for (const row of list) {
      const title = row.querySelector('.grow')?.textContent;
      if (!title) continue;
      syncVisibility(row, title);
      if (/\(LS\)/i.test(title) || row.dataset.moremodgProgress === String(selectedDate)) continue;
      row.dataset.moremodgProgress = String(selectedDate);
      const index = savedProgress(title, selectedDate);
      if (index !== null) coursePosition(row, index)?.forEach(([field, value]) => setField(field, value));
    }
    if (actions) return;
    const group = document.createElement('div');
    group.id = 'moremodg-progress-actions';
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'btn btn-md btn-white w-48 shrink-0 justify-center';
    save.textContent = 'Save Self-Paced Progress';
    const status = document.createElement('div');
    status.className = 'text-xs text-gray-600';
    status.setAttribute('role', 'status');
    save.onclick = () => {
      const date = Date.parse(input.value);
      if (!Number.isFinite(date)) return;
      let count = 0;
      for (const row of rows()) {
        const title = row.querySelector('.grow')?.textContent;
        const [week, day] = row.querySelectorAll('select');
        if (!title || /\(LS\)/i.test(title) || !week?.value || !day?.value) continue;
        const index = (Number(week.value) - 1) * 5 + Number(day.value) - 1;
        localStorage.setItem(progressKey(title), `${index}/${date}`);
        row.dataset.moremodgProgress = String(date);
        count++;
      }
      status.textContent = count ? `Saved ${count} self-paced course${count === 1 ? '' : 's'} for ${input.value}.` : 'No self-paced courses to save.';
    };
    const button = document.createElement('button');
    button.type = 'button';
    button.id = 'moremodg-advance-all';
    button.className = 'btn btn-md btn-blue-secondary w-48 shrink-0 justify-center';
    button.textContent = 'Advance All to Today';
    button.onclick = async () => {
      const today = todayPosition();
      const date = today.date;
      const previous = Date.parse(input.value);
      if (!Number.isFinite(previous)) return;
      const targets = new Map();
      for (const row of rows()) {
        const title = row.querySelector('.grow')?.textContent;
        if (!title) continue;
        if (/\(LS\)/i.test(title)) {
          targets.set(title, today.index);
          continue;
        }
        const [week, day] = row.querySelectorAll('select');
        if (!week?.value || !day?.value) continue;
        const current = (Number(week.value) - 1) * 5 + Number(day.value) - 1;
        const index = savedProgress(title, date) ?? current + schoolDaysBetween(previous, date);
        targets.set(title, index);
        localStorage.setItem(progressKey(title), `${index}/${date}`);
      }
      button.disabled = true;
      try {
        input.dataset.moremodgDate = new Date(date).toISOString().slice(0, 10);
        document.dispatchEvent(new Event('moremodg-weekly-date'));
        // Vue can replace the rows after a date change and the day menu after a week change.
        const nextRender = () => new Promise(resolve => requestAnimationFrame(resolve));
        await nextRender();
        function targetFor(row) {
          const title = row.querySelector('.grow')?.textContent;
          return targets.has(title) ? coursePosition(row, targets.get(title)) : null;
        }
        for (const fieldIndex of [0, 1]) {
          for (const row of rows()) {
            const target = targetFor(row);
            if (target) setField(...target[fieldIndex]);
          }
          await nextRender();
        }
        const updated = rows().filter(row => targetFor(row)?.every(([field, value]) => field.value === value)).length;
        status.textContent = `Updated ${updated} of ${targets.size} courses for ${input.value}.`;
      } finally {
        button.disabled = false;
      }
    };
    function actionRow(control, id, text) {
      const row = document.createElement('div');
      row.className = 'flex flex-wrap items-center gap-x-3 gap-y-1';
      const description = document.createElement('span');
      description.className = 'text-sm font-semibold';
      description.style.flex = '1 1 16rem';
      description.id = id;
      description.textContent = text;
      control.setAttribute('aria-describedby', id);
      row.append(control, description);
      return row;
    }
    group.className = 'space-y-3';
    group.append(
      actionRow(save, 'moremodg-save-help', 'Choose a week and day for each self-paced course below, then save those choices for the selected start date.'),
      actionRow(button, 'moremodg-advance-help', 'Move the list date and all courses to the current school day. Teacher-led courses follow the school calendar. Self-paced courses advance from their saved progress.')
    );
    group.append(status);
    status.classList.add('empty:hidden');
    const dateRow = input.closest('.flex.items-center');
    if (dateRow) dateRow.after(group);
    else list[0].parentElement.before(group);
  }
  document.addEventListener('change', event => {
    if (event.target === picker()) { refresh(); return; }
    const row = event.target.closest(progressRow);
    const title = row?.querySelector('.grow')?.textContent;
    if (!title) return;
    if (event.target.matches('input[id^="visible-checkbox-"]')) {
      syncVisibility(row, title);
      return;
    }

  });
  refresh();
  new MutationObserver(refresh).observe(document.body, { childList: true, subtree: true });
  window.addEventListener('focus', refresh);
}

function resetHomeSelectionOnDirectLoad() {
  if (homeSelectionHandled || !studentHomePath()) return;
  homeSelectionHandled = true;
  const navigation = performance.getEntriesByType('navigation')[0];
  const navigationType = navigation?.type || 'navigate';
  const referrer = document.referrer;
  const fromPortalPage = referrer && (() => {
    try {
      const path = new URL(referrer).pathname;
      return /\/syllabi(?:\/|$)|\/studentwork(?:\/|$)/i.test(path);
    } catch { return false; }
  })();
  if (!referrer || (navigationType !== 'back_forward' && !fromPortalPage)) {
    localStorage.removeItem('moremodgSelectedWeek');
    localStorage.removeItem('moremodgSelectedDay');
    debug('Reset week/day selection for direct home-page load.');
  } else {
    debug('Preserved week/day selection while returning within the portal.', { navigationType, referrer });
  }
}

function renderPanel(data) {
  enhanceHomeCourses();
  resetHomeSelectionOnDirectLoad();
  const existing = document.getElementById('moremodg-weekly-work');
  if (existing) existing.remove();
  const heading = [...document.querySelectorAll('h3')].find((node) => cleanText(node.textContent) === 'Courseload Summary');
  const grid = heading?.parentElement?.nextElementSibling;
  if (!grid) {
    debug('Could not find Courseload Summary.');
    return;
  }
  const panel = document.createElement('div');
  panel.id = 'moremodg-weekly-work';
  panel.className = 'tw-panel tw-panel-divide';
  panel.innerHTML = `
    <div class="tw-panel-heading tw-panel-padding-sm flex items-center justify-between">
      <h2>Unified Syllabus</h2><span class="text-xs text-gray-500">MoreMODG Enhancement</span>
    </div>
    <div class="tw-panel-padding-sm">
      <div class="flex items-center gap-2 mb-3">
        <select id="moremodg-week" class="tw-form-select text-sm flex-none w-48" aria-label="MODG week"></select>
        <select id="moremodg-day" class="tw-form-select text-sm flex-none w-36" aria-label="Calendar weekday"></select>
      </div>
      <div id="moremodg-body"></div>
    </div>`;
  let layout = document.getElementById('moremodg-home-layout');
  if (!layout) {
    layout = document.createElement('div');
    layout.id = 'moremodg-home-layout';
    layout.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,24rem),1fr));gap:1rem;align-items:start;grid-column:1 / -1;min-width:0';
    grid.prepend(layout);
    const coursesPanel = homePanel('Courses');
    if (coursesPanel) {
      const oldColumn = coursesPanel.parentElement;
      layout.append(coursesPanel);
      // Leave any other portal sections in their original column.
      if (oldColumn !== grid && oldColumn !== layout && !oldColumn.children.length) oldColumn.hidden = true;
    }
    const schedulePanel = homePanel('Teacher Support Schedule');
    const scheduleColumn = schedulePanel?.parentElement;
    if (schedulePanel?.hidden && scheduleColumn !== grid && scheduleColumn !== layout
      && [...scheduleColumn.children].every((child) => child.hidden)) scheduleColumn.hidden = true;
  }
  layout.append(panel);
  const weekSelect = panel.querySelector('#moremodg-week');
  const daySelect = panel.querySelector('#moremodg-day');
  const body = panel.querySelector('#moremodg-body');
  const weeks = [...new Set(data.syllabi.flatMap((s) => s.weeks.map((w) => w.week)))].sort((a, b) => a - b);
  const saved = Number(localStorage.getItem('moremodgSelectedWeek'));
  weeks.forEach((week) => weekSelect.add(new Option(`MODG Week ${week}`, week)));
  weekSelect.value = String(weeks.includes(saved) ? saved : weeks.includes(defaultModgWeek()) ? defaultModgWeek() : weeks[0]);
  function updateDays() {
    const today = todayPosition();
    const calendarWeek = Math.min(MAX_MODG_WEEK, 1 + Math.floor(today.index / 5));
    const calendarDay = new Date(today.date).getUTCDay();
    const week = Number(weekSelect.value);
    const days = [1, 2, 3, 4, 5];
    const savedDay = localStorage.getItem('moremodgSelectedDay');
    const previousDay = daySelect.value || savedDay || String(defaultModgDay());
    const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    daySelect.replaceChildren(...days.map((day) => new Option(weekdays[day - 1], day)));
    daySelect.add(new Option('All weekdays', 'all'));
    daySelect.value = previousDay === 'all' || days.includes(Number(previousDay)) ? String(previousDay) : String(defaultModgDay());
    body.replaceChildren();
    data.syllabi.forEach((syllabus) => {
      const section = document.createElement('section'); section.className = 'border-t border-gray-200 mt-3 pt-3';
      section.innerHTML = `<h3 class="font-semibold text-gray-600 text-sm mb-1"><a class="tw-link"></a></h3><div class="assignment prose prose-sm max-w-none text-gray-700"></div>`;
      section.dataset.visibilityKey = visibilityKey(syllabus.title);
      section.hidden = localStorage.getItem(section.dataset.visibilityKey) === 'hidden';
      const syllabusLink = section.querySelector('h3 a');
      syllabusLink.textContent = syllabus.title;
      const syllabusUrl = new URL(syllabus.url);
      syllabusUrl.hash = `week-ls-${week}`;
      syllabusLink.href = syllabusUrl.href;
      syllabusLink.setAttribute('aria-label', `${syllabus.title}, Week ${week}`);
      const assignmentBody = section.querySelector('.assignment');
      const meetingDay = syllabusStartDay(syllabus, currentCourses);
      const startDay = meetingDay ?? 1;
      const scheduleNote = document.createElement('div');
      scheduleNote.className = 'text-xs text-gray-500 mb-2';
      scheduleNote.textContent = meetingDay === null
        ? 'Day 1: Monday (no matching meeting weekday available)'
        : `Day 1: ${weekdays[startDay - 1]}`;
      assignmentBody.before(scheduleNote);
      const course = syllabusCourse(syllabus, currentCourses);
      course?.meetings.forEach((meeting) => {
        if (meeting.upcoming) assignmentBody.before(meeting.upcoming);
      });
      const selectedDays = daySelect.value === 'all' ? days : [Number(daySelect.value)];
      const position = savedProgress(syllabus.title, today.date);
      selectedDays.forEach((day) => {
        const offset = (week - calendarWeek) * 5 + day - calendarDay;
        const index = position === null ? null : Math.max(0, Math.min(position + offset, Math.max(...syllabus.weeks.map(entry => entry.week)) * 5 - 1));
        const assignment = index === null ? latestAssignment(syllabus, week, day, startDay)
          : latestAssignment(syllabus, Math.floor(index / 5) + 1, index % 5 + 1, 1);
        const dayBlock = document.createElement('div');
        dayBlock.className = selectedDays.length > 1 ? 'mb-3' : '';
        const label = document.createElement('div');
        label.className = 'font-semibold text-gray-500 not-prose';
        label.textContent = `${weekdays[day - 1]}${assignment ? ` · Week ${assignment.week}, Day ${assignment.day}` : ''}`;
        dayBlock.append(label);
        if (assignment && selectedDays.length === 1) {
          syllabusUrl.hash = `week-ls-${assignment.week}`;
          syllabusLink.href = syllabusUrl.href;
          syllabusLink.setAttribute('aria-label', `${syllabus.title}, Week ${assignment.week}, Day ${assignment.day}`);
        }
        const content = document.createElement('div');
        content.innerHTML = assignment?.html || '<p class="italic text-gray-500">No assignment in the past seven days.</p>';
        dayBlock.appendChild(content);
        assignmentBody.appendChild(dayBlock);
      });
      body.appendChild(section);
    });
    localStorage.setItem('moremodgSelectedWeek', String(week));
    localStorage.setItem('moremodgSelectedDay', String(daySelect.value));
  }
  weekSelect.addEventListener('change', updateDays); daySelect.addEventListener('change', updateDays);
  updateDays();
}

function enhanceSyllabusPage() {
  const weekSelect = document.getElementById('select-week');
  if (!weekSelect || document.getElementById('moremodg-jump-today')) return;
  const controls = weekSelect.parentElement;
  if (!controls) return;
  controls.classList.add('relative', 'flex', 'items-center', 'gap-2', 'flex-nowrap');

  const button = document.createElement('button');
  button.id = 'moremodg-jump-today';
  button.type = 'button';
  button.className = 'btn btn-sm btn-white rounded-none border-0 whitespace-nowrap min-w-36 text-base font-normal inline-flex items-center justify-center text-center';
  button.textContent = 'Jump to Today';
  button.style.whiteSpace = 'nowrap';
  button.style.width = '10rem';
  button.style.minWidth = '10rem';
  button.style.flex = '0 0 10rem';
  button.style.overflow = 'visible';
  button.style.boxShadow = '0 1px 3px rgba(15, 23, 42, 0.22)';
  button.style.justifyContent = 'center';
  button.style.textAlign = 'center';

  const info = document.createElement('button');
  info.type = 'button';
  info.className = 'btn btn-sm btn-white rounded-none border-0 text-gray-500';
  info.textContent = 'ⓘ';
  info.style.display = 'inline-flex';
  info.style.width = '2.5rem';
  info.style.minWidth = '2.5rem';
  info.style.flex = '0 0 2.5rem';
  info.style.alignItems = 'center';
  info.style.justifyContent = 'center';
  info.setAttribute('aria-expanded', 'false');
  info.setAttribute('aria-controls', 'moremodg-week-info');
  info.setAttribute('aria-label', 'How automatic week and day selection works');
  const infoPanel = document.createElement('div');
  infoPanel.id = 'moremodg-week-info';
  infoPanel.className = 'absolute right-0 top-full z-10 mt-2 hidden w-80 rounded border border-gray-200 bg-white p-3 text-left text-xs text-gray-600 shadow-lg';
  infoPanel.textContent = 'Automatic week selection maps Week 36 of the year to MODG Week 1, then advances one MODG week per school week for 32 weeks. For 2026–27, progress pauses November 23–29, December 21–January 10, and March 25–31. The button jumps to the exact week when available, or the closest earlier week. On the home page, syllabus Day 1 starts on the matching class meeting weekday, and later days skip weekends. Courses without a matching meeting weekday start on Monday. The unified syllabus shows the most recent nonblank assignment within seven calendar days of the selected weekday. Families using different school calendars may need to select a week manually. (Click elsewhere to close.)';

  const actionGroup = document.createElement('div');
  actionGroup.className = 'inline-flex items-center overflow-hidden rounded-md border border-gray-300';
  actionGroup.style.flex = '0 0 auto';
  actionGroup.style.overflow = 'hidden';
  actionGroup.append(button, info);
  button.style.borderRight = '1px solid #d1d5db';
  controls.append(actionGroup, infoPanel);
  info.addEventListener('click', () => {
    const isOpen = !infoPanel.classList.contains('hidden');
    infoPanel.classList.toggle('hidden', isOpen);
    info.setAttribute('aria-expanded', String(!isOpen));
  });
  document.addEventListener('click', (event) => {
    if (!controls.contains(event.target)) {
      infoPanel.classList.add('hidden');
      info.setAttribute('aria-expanded', 'false');
    }
  });
  info.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      infoPanel.classList.add('hidden');
      info.setAttribute('aria-expanded', 'false');
      info.focus();
    }
  });
  button.addEventListener('click', () => {
    const availableWeeks = [...weekSelect.options]
      .map((option) => Number(option.value))
      .filter((week) => Number.isFinite(week) && week > 0);
    if (!availableWeeks.length) return;
    const targetWeek = defaultModgWeek();
    const earlierWeeks = availableWeeks.filter((value) => value <= targetWeek);
    const week = earlierWeeks.length ? Math.max(...earlierWeeks) : Math.min(...availableWeeks);
    weekSelect.value = String(week);
    weekSelect.dispatchEvent(new Event('change', { bubbles: true }));

    const targetAnchor = [...document.querySelectorAll(`.week-anchor[data-week="${week}"]`)].find((anchor) => {
      const panel = anchor.nextElementSibling;
      const hidden = anchor.classList.contains('hidden') || (panel && getComputedStyle(panel).display === 'none');
      return !hidden;
    }) || document.querySelector(`.week-anchor[data-week="${week}"]`);
    const targetPanel = [...document.querySelectorAll('.assignment-panel')].find((panel) => {
      const hidden = panel.classList.contains('hidden') || getComputedStyle(panel).display === 'none';
      return !hidden && new RegExp(`^Week\\s+${week}\\s*,`, 'i').test(cleanText(panel.querySelector('h2')?.textContent || ''));
    });
    (targetAnchor || targetPanel)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    debug('Jumped to the calculated syllabus week.', { requestedWeek: targetWeek, selectedWeek: week });
  });
  debug('Added Jump to Today to syllabus page.');
}

function findStudentWorkFilter() {
  const candidates = [...document.querySelectorAll('#studentwork-app select, select')]
    .filter((select, index, all) => all.indexOf(select) === index)
    .filter((select) => select.id !== 'select_schoolyear'
      && !/^DataTables_Table_0_length$/.test(select.name || select.id)
      && select.options.length >= 2);
  const labeledFilter = candidates.find((select) => [...select.options]
    .some((option) => /Filter by Course|All courses/i.test(option.textContent.trim())));
  if (labeledFilter) return labeledFilter;

  // On a class-specific Student Work view the portal removes the “Filter by
  // Course” option, but leaves the course selector inside this app.
  return candidates.find((select) => select.closest('#studentwork-app'));
}

function enhanceStudentWorkFilter() {
  const filter = findStudentWorkFilter();
  if (!filter || filter.options.length < 2) return;
  let style = document.getElementById('moremodg-studentwork-style');
  if (!style) {
    style = document.createElement('style');
    style.id = 'moremodg-studentwork-style';
    style.textContent = '.moremodg-course-filter { display: none !important; } .moremodg-course-list { width: 100%; }';
    document.head.appendChild(style);
  }
  const optionCount = String(filter.options.length);
  const container = filter.parentElement;
  if (!container) return;
  let list = container.querySelector('[data-moremodg-course-list]');
  if (!list) {
    list = document.createElement('div');
    list.dataset.moremodgCourseList = 'true';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', 'Filter student work by course');
    list.className = 'border border-gray-300 rounded bg-white divide-y divide-gray-200 overflow-hidden moremodg-course-list';
    container.appendChild(list);
  }
  // The portal may replace the select element while keeping its parent. Bind
  // each new select, rather than assuming the first one is still live.
  if (filter.dataset.moremodgChangeBound !== 'true') {
    filter.dataset.moremodgChangeBound = 'true';
    filter.addEventListener('change', () => {
      const currentList = filter.parentElement?.querySelector('[data-moremodg-course-list]');
      if (currentList) renderCourseList(filter, currentList);
    });
  }
  filter.classList.add('moremodg-course-filter');
  filter.style.display = 'none';
  filter.removeAttribute('multiple');
  filter.setAttribute('aria-label', 'Filter student work by course');
  if (filter.dataset.moremodgExpanded === 'true'
    && filter.dataset.moremodgOptionCount === optionCount
    && filter.classList.contains('moremodg-course-filter')
    && filter.style.display === 'none'
    && !filter.hasAttribute('multiple')
    && filter.getAttribute('aria-label') === 'Filter student work by course'
    && list.isConnected
    && list.dataset.moremodgValue === filter.value) {
    return;
  }
  filter.dataset.moremodgExpanded = 'true';
  filter.dataset.moremodgOptionCount = optionCount;
  filter.style.minWidth = '18rem';
  renderCourseList(filter, list);
  debug('Expanded student work course filter.', { options: filter.options.length });
}

function renderCourseList(filter, list) {
  list.replaceChildren();
  list.dataset.moremodgValue = filter.value;
  [...filter.options].forEach((option) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'block w-full px-3 py-2 text-left text-sm hover:bg-gray-50';
    if (option.value === filter.value) item.className += ' bg-blue-50 font-semibold text-blue-800';
    item.textContent = option.textContent.trim();
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', String(option.value === filter.value));
    item.addEventListener('click', () => {
      filter.value = option.value;
      filter.dispatchEvent(new Event('change', { bubbles: true }));
    });
    list.appendChild(item);
  });
}

function enhanceStudentWorkLayout() {
  const app = document.getElementById('studentwork-app');
  const table = document.getElementById('DataTables_Table_0_wrapper');
  if (!app || !table) return;

  const oldLayout = document.getElementById('moremodg-studentwork-layout');
  if (oldLayout?.contains(table)) {
    oldLayout.parentNode.insertBefore(table, oldLayout);
    oldLayout.remove();
  }
  const assignmentList = table.querySelector('.dt-table');
  if (!assignmentList) return;

  const filter = findStudentWorkFilter();
  const filterContainer = filter?.parentElement;
  let layout = document.getElementById('moremodg-studentwork-layout');
  if (!layout) {
    layout = document.createElement('div');
    layout.id = 'moremodg-studentwork-layout';
    layout.className = 'lg:flex lg:items-start lg:gap-5';
    const sidebar = document.createElement('div');
    sidebar.className = 'lg:w-64 lg:flex-none mb-4 lg:mb-0';
    assignmentList.parentNode.insertBefore(layout, assignmentList);
    layout.append(sidebar, assignmentList);
  }
  assignmentList.classList.add('flex-1', 'min-w-0', 'w-full');
  assignmentList.style.flex = '1 1 auto';
  assignmentList.style.minWidth = '0';
  assignmentList.style.width = '100%';
  const assignmentTable = assignmentList.querySelector('table');
  if (assignmentTable) assignmentTable.style.width = '100%';
  const sidebar = layout.firstElementChild;
  if (filterContainer && sidebar && !filterContainer.dataset.moremodgMoved) {
    filterContainer.dataset.moremodgMoved = 'true';
    filterContainer.classList.add('w-full');
    sidebar.appendChild(filterContainer);
    debug('Moved student work course filter beside assignments.');
  }

  const lengthSelect = document.querySelector('select[name="DataTables_Table_0_length"]');
  if (lengthSelect && lengthSelect.options.length) {
    const maximum = lengthSelect.options[lengthSelect.options.length - 1].value;
    if (lengthSelect.value !== maximum) {
      lengthSelect.value = maximum;
      lengthSelect.dispatchEvent(new Event('change', { bubbles: true }));
      debug('Set student work entries limit to maximum.', { maximum });
    }
  }
}

window.addEventListener('storage', event => {
  if (event.key && !event.key.startsWith('moremodg-visible/')) return;
  document.querySelectorAll('#moremodg-body section[data-visibility-key]').forEach(section => {
    const key = section.dataset.visibilityKey;
    if (!event.key || event.key === key) section.hidden = localStorage.getItem(key) === 'hidden';
  });
});

chrome.runtime?.onMessage?.addListener((message, sender, sendResponse) => {
  if (message?.type === 'MODG_SETUP') { setup().then(sendResponse).catch((error) => sendResponse({ ok: false, error: error.message })); return true; }
});

chrome.storage.local.get([STORAGE_KEYS.home, STORAGE_KEYS.data, STORAGE_KEYS.enabled]).then(({ modgHome, modgData, modgEnabled }) => {
  if (modgEnabled && modgHome === studentHomePath() && modgData?.syllabi?.length) renderPanel(modgData);
}).catch(() => {});

chrome.storage.local.get(STORAGE_KEYS.enabled).then(({ modgEnabled }) => {
  if (!modgEnabled) return;
  if (studentHomePath()) enhanceHomeCourses();
  enhanceWeeklyList();
  enhanceSyllabusPage();
  enhanceStudentWorkFilter();
  enhanceStudentWorkLayout();
  const studentWorkObserver = new MutationObserver(enhanceStudentWorkFilter);
  studentWorkObserver.observe(document.documentElement, {
    childList: true,
    subtree: true
  });
  const studentWorkLayoutObserver = new MutationObserver(enhanceStudentWorkLayout);
  studentWorkLayoutObserver.observe(document.documentElement, { childList: true, subtree: true });
  window.setTimeout(enhanceStudentWorkFilter, 250);
  window.setTimeout(enhanceStudentWorkFilter, 1000);
  window.setTimeout(enhanceStudentWorkFilter, 2500);
  window.setTimeout(enhanceStudentWorkLayout, 250);
  window.setTimeout(enhanceStudentWorkLayout, 1000);
  window.setTimeout(enhanceStudentWorkLayout, 2500);
  const studentWorkRetry = window.setInterval(() => enhanceStudentWorkFilter(), 1000);
  window.setTimeout(() => window.clearInterval(studentWorkRetry), 30000);
}).catch(() => {});
