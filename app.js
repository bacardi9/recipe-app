/* My Recipe — recipes & shopping list. Plain JS, no frameworks. */
const $  = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => (s || '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const API = 'https://www.themealdb.com/api/json/v1/1';
const PEXELS_KEY = 'PASTE_YOUR_KEY_HERE'; 
const PURGE_MS = 24 * 60 * 60 * 1000;

// Rotating proxies to fetch YouTube data without API keys and bypass blocks
const PIPED_INSTANCES = [
  'https://pipedapi.kavin.rocks',
  'https://pipedapi.adminforge.de',
  'https://pipedapi.in.projectsegfau.lt'
];

const DB = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
};
let saved = DB.get('mise.saved', []);
let list  = DB.get('mise.list',  []);
let current = null, selection = new Set(), resultsById = {};
let mode = 'recipes';

/* ── API ── */
async function searchMeals(q) {
  const r = await fetch(`${API}/search.php?s=${encodeURIComponent(q)}`);
  return (await r.json()).meals || [];
}
async function lookupMeal(id) {
  const r = await fetch(`${API}/lookup.php?i=${id}`);
  return (await r.json()).meals?.[0] || null;
}
async function pexelsPreview(query) {
  if (!PEXELS_KEY || PEXELS_KEY.includes('PASTE_')) return null;
  query = (query || 'cooking').toLowerCase();
  const cache = DB.get('mise.vcache', {});
  if (cache[query]) return cache[query];
  try {
    const r = await fetch(
      `https://api.pexels.com/videos/search?query=${encodeURIComponent(query + ' cooking')}&per_page=3&orientation=portrait`,
      { headers: { Authorization: PEXELS_KEY } });
    if (!r.ok) return null;
    const j = await r.json();
    for (const v of j.videos || []) {
      const f = (v.video_files || []).filter(f => f.file_type === 'video/mp4')
        .sort((a, b) => (a.quality === 'sd' ? 0 : 1) - (b.quality === 'sd' ? 0 : 1))[0];
      if (f?.link) { cache[query] = f.link; DB.set('mise.vcache', cache); return f.link; }
    }
    return null;
  } catch { return null; }
}
function loadPreview(m) {
  const q = (ingredientsOf(m)[0]?.name || m.strMeal).split(' ').slice(-1)[0];
  pexelsPreview(q).then(url => {
    if (!url || current !== m || !$('#sheet').classList.contains('open')) return;
    const vid = document.createElement('video');
    vid.src = url; vid.muted = true; vid.loop = true; vid.playsInline = true;
    vid.poster = m.strMealThumb;
    vid.addEventListener('canplay', () => { vid.play().catch(() => {}); vid.classList.add('on'); });
    $('#hero').insertBefore(vid, $('#hero').firstChild);
  });
}

/* ── Discover ── */
const CHIPS = ['Chicken', 'Pasta', 'Vegetarian', 'Seafood', 'Beef', 'Dessert', 'Breakfast', 'Vegan', 'Doro Wot', 'Misir Wot'];
function renderChips() { $('#chips').innerHTML = CHIPS.map(c => `<button class="chip">${c}</button>`).join(''); }
function skeletons() {
  const phClass = mode === 'videos' ? 'card video skel' : 'card skel';
  $('#results').innerHTML = Array(6).fill(`<div class="${phClass}"><div class="ph"></div><div class="ln"></div></div>`).join('');
  $('#searchEmpty').hidden = true;
}

// Unified Card HTML for both Recipes and Videos
function cardHTML(item) {
  const isVideo = !!item.vidId;
  const id = isVideo ? item.vidId : item.idMeal;
  const title = isVideo ? item.title : item.strMeal;
  const thumb = isVideo ? item.thumbnail : `${item.strMealThumb}/preview`;
  const sub = isVideo ? item.uploader : `${item.strCategory} · ${item.strArea}`;
  
  // Check if saved
  const isSaved = saved.some(s => s.id === id);
  
  const playBadge = isVideo ? `<span class="playbadge"><svg viewBox="0 0 24 24" width="18" height="18"><path d="M8 5v14l11-7z" fill="currentColor"/></svg></span>` : '';

  return `<article class="card ${isVideo ? 'video' : ''}" data-id="${id}" data-type="${isVideo ? 'video' : 'recipe'}">
    <img loading="lazy" src="${thumb}" alt="${esc(title)}">
    ${playBadge}
    <div class="info"><h3>${esc(title)}</h3><div class="sub">${esc(sub)}</div></div>
    <button class="bmk ${isSaved ? 'on' : ''}" data-bmk aria-label="Save">
      <svg viewBox="0 0 24 24" class="ic"><path d="M6 3h12v18l-6-4.5L6 21z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>
    </button></article>`;
}

function renderResults(items, q) {
  resultsById = {}; 
  items.forEach(m => resultsById[m.idMeal || m.vidId] = m);
  $('#results').innerHTML = items.map(cardHTML).join('');
  $('#searchEmpty').hidden = items.length > 0;
  if (!items.length) $('#searchEmpty').querySelector('p').textContent = `No dishes matched “${q}”. Try another word.`;
}

async function runSearch(q) {
  q = q.trim(); if (q.length < 2) return;
  if (mode === 'videos') return runVideoSearch(q);
  skeletons();
  renderResults(await searchMeals(q), q);
}

// Fetches YouTube videos and formats them exactly like recipes
async function runVideoSearch(q) {
  skeletons();
  let data = null;
  
  for (const instance of PIPED_INSTANCES) {
    try {
      const r = await fetch(`${instance}/search?q=${encodeURIComponent(q)}&filter=videos`);
      if (r.ok) {
        data = await r.json();
        break;
      }
    } catch (e) { /* try next instance */ }
  }

  if (!data || !data.items) {
    $('#results').innerHTML = '';
    $('#searchEmpty').hidden = false;
    $('#searchEmpty').querySelector('h3').textContent = 'Connection issue';
    $('#searchEmpty').querySelector('p').textContent = 'The free video proxies are temporarily rate-limited. Try again in a few minutes.';
    return;
  }

  // Map YouTube results to our unified recipe format
  const videos = data.items.filter(i => i.type === 'stream').slice(0, 12).map(v => ({
    vidId: v.url.split('v=')[1],
    title: decodeHTML(v.title),
    thumbnail: v.thumbnail,
    uploader: decodeHTML(v.uploaderName),
    strYoutube: `https://www.youtube.com/watch?v=${v.url.split('v=')[1]}`
  }));
  
  renderResults(videos, q);
}

function decodeHTML(s) { const t = document.createElement('textarea'); t.innerHTML = s; return t.value; }

function setMode(m) {
  mode = m;
  $('#segRecipes').classList.toggle('active', m === 'recipes');
  $('#segVideos').classList.toggle('active', m === 'videos');
  $('#results').innerHTML = '';
  $('#searchEmpty').hidden = false;
  
  if (m === 'videos') {
    $('#searchEmpty').querySelector('h3').textContent = 'Watch Inside the App';
    $('#searchEmpty').querySelector('p').textContent = 'Search any dish (like Doro Wot) to see videos, save them, and add ingredients to your list.';
  } else {
    $('#searchEmpty').querySelector('h3').textContent = 'What are we cooking?';
    $('#searchEmpty').querySelector('p').textContent = 'Search any dish or ingredient, or tap a category above.';
  }
}

/* ── Saved ── */
function renderSaved() {
  $('#savedGrid').innerHTML = saved.map(m => cardHTML(m)).join('');
  $('#savedEmpty').hidden = saved.length > 0;
  $('#savedCount').textContent = saved.length ? `${saved.length} saved` : '';
}
function toggleSave(item) {
  const id = item.vidId || item.idMeal;
  const i = saved.findIndex(s => s.id === id);
  
  if (i >= 0) { 
    saved.splice(i, 1); 
    toast('Removed from saved'); 
  } else {
    // Save in a unified format
    saved.push({ 
      id: id, 
      vidId: item.vidId || null,
      title: item.title || item.strMeal, 
      thumb: item.thumbnail || item.strMealThumb, 
      uploader: item.uploader || null,
      category: item.strCategory || 'Video', 
      area: item.strArea || '' 
    });
    toast('Saved to your recipes');
  }
  DB.set('mise.saved', saved);
  renderSaved();
  // Update bookmark icons in current view
  $$('.card .bmk').forEach(b => b.classList.toggle('on', saved.some(s => s.id === b.closest('.card').dataset.id)));
}

/* ── Recipe / Video sheet ── */
function ingredientsOf(m) {
  const out = [];
  if (!m) return out;
  for (let i = 1; i <= 20; i++) {
    const name = m[`strIngredient${i}`]?.trim();
    if (name) out.push({ name, measure: m[`strMeasure${i}`]?.trim() || '' });
  }
  return out;
}

// The magic unified opener: handles both standard recipes and YouTube videos
async function openDetail(id, type) {
  const sheet = $('#sheet');
  sheet.classList.add('open'); sheet.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
  
  // Reset UI
  $('.cta-wrap').style.display = 'block';
  $('#hero').querySelector('iframe')?.remove();
  $('#hero').querySelector('video')?.remove();
  if(!$('#hero').querySelector('img')) {
    $('#hero').insertAdjacentHTML('afterbegin', '<img id="dImg" alt="">');
  }
  $('#dImg').style.display = 'block';
  
  $('#dTitle').textContent = 'Loading…'; 
  $('#dIng').innerHTML = ''; 
  $('#dSteps').textContent = '';
  $('#dPlay').hidden = true; 
  $('#addSel').disabled = true;

  let m = resultsById[id];
  let isVideo = type === 'video' || (m && m.vidId);
  let mealData = null;

  if (isVideo) {
    // It's a video! Inject the YouTube player directly into the hero
    $('#dImg').style.display = 'none'; // Hide standard image
    const iframe = document.createElement('iframe');
    iframe.src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&modestbranding=1`;
    iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture';
    iframe.allowFullscreen = true;
    $('#hero').appendChild(iframe);
    
    $('#dTitle').textContent = m ? m.title : 'Video Recipe';
    $('#dMeta').innerHTML = `<span class="meta">Video</span><span class="meta plain">${m ? esc(m.uploader) : 'YouTube'}</span>`;
    
    // Try to find matching ingredients in the recipe database using the video title
    $('#dSteps').textContent = 'Searching for ingredients...';
    const searchQuery = m ? m.title.split('|')[0].split('-')[0].trim() : id; // Clean up title for search
    const meals = await searchMeals(searchQuery);
    
    if (meals.length > 0) {
      mealData = meals[0]; // Grab the first matching recipe for ingredients
      $('#dSteps').textContent = `Ingredients auto-matched from "${mealData.strMeal}".\n\nEnjoy the video!`;
    } else {
      mealData = { strMeal: m ? m.title : 'Video', strInstructions: 'Enjoy the video! Swipe down or tap outside to close.' };
      $('#dSteps').textContent = 'No exact ingredient match found in our database. Enjoy the video!';
    }
  } else {
    // Standard Recipe
    if (!m || !m.strInstructions) m = await lookupMeal(id);
    if (!m) { closeSheet(); return; }
    mealData = m;
    $('#dImg').src = m.strMealThumb;
    $('#dTitle').textContent = m.strMeal;
    const tags = (m.strTags || '').split(',').filter(Boolean).slice(0, 2);
    $('#dMeta').innerHTML = `<span class="meta">${esc(m.strCategory)}</span><span class="meta plain">${esc(m.strArea)}</span>` +
      tags.map(t => `<span class="meta plain">${esc(t)}</span>`).join('');
    $('#dSteps').textContent = (m.strInstructions || '').replace(/\r\n/g, '\n').trim();
    if (m.strYoutube) $('#dPlay').hidden = false;
  }

  current = { ...mealData, idMeal: id, vidId: isVideo ? id : null };
  selection = new Set(ingredientsOf(mealData).keys());
  renderIngredients();
  if (!isVideo) loadPreview(mealData);
  $('.sheet-body').scrollTop = 0;
}

function renderIngredients() {
  const ings = ingredientsOf(current);
  if (ings.length === 0) {
    $('#dIng').innerHTML = '<li class="ing" style="justify-content:center; color:var(--mu); padding: 20px 0;">No structured ingredients available for this video.</li>';
    $('#dSel').textContent = '';
    $('#addSel').disabled = true;
    $('#addSel').textContent = 'No Ingredients Found';
    return;
  }
  $('#dIng').innerHTML = ings.map((g, i) => `<li class="ing ${selection.has(i) ? 'checked' : ''}" data-i="${i}">
      <span class="box"><svg viewBox="0 0 24 24" class="ic"><path d="M5 12l5 5 9-11" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></span>
      <span class="name">${esc(g.name)}</span><span class="measure">${esc(g.measure)}</span></li>`).join('');
  $('#dSel').textContent = `${selection.size} of ${ings.length} selected`;
  const btn = $('#addSel');
  btn.disabled = selection.size === 0;
  btn.textContent = selection.size ? `Add ${selection.size} item${selection.size > 1 ? 's' : ''} to shopping list` : 'Select ingredients';
}

function closeSheet() {
  $('#sheet').classList.remove('open');
  $('#sheet').setAttribute('aria-hidden', 'true');
  document.body.style.overflow = '';
  $('#hero').querySelector('iframe')?.remove(); // Stop video playback
}

function addSelectionToList() {
  const ings = ingredientsOf(current);
  let added = 0;
  const sourceName = current.strMeal || 'Video';
  selection.forEach(i => {
    const g = ings[i];
    if (list.some(x => x.name.toLowerCase() === g.name.toLowerCase())) return;
    list.push({ id: `${current.idMeal}-${i}`, name: g.name, qty: g.measure, src: sourceName, checked: false, checkedAt: 0 });
    added++;
  });
  DB.set('mise.list', list);
  renderList(); closeSheet();
  toast(added ? `Added ${added} item${added > 1 ? 's' : ''}` : 'Already on your list', added ? 'View list' : null, () => switchTab('list'));
}

/* ── Shopping list + swipe ── */
function renderList() {
  $('#list').innerHTML = list.map(it => `<li class="item ${it.checked ? 'checked' : ''}" data-id="${it.id}">
      <div class="behind">Delete
        <svg viewBox="0 0 24 24" width="16" height="16"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </div>
      <div class="row">
        <span class="box"><svg viewBox="0 0 24 24" class="ic"><path d="M5 12l5 5 9-11" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></span>
        <span class="txt"><span class="name">${esc(it.name)}</span><span class="src">from ${esc(it.src)}</span></span>
        ${it.qty ? `<span class="qty">${esc(it.qty)}</span>` : ''}
      </div></li>`).join('');
  $('#listEmpty').hidden = list.length > 0;
  const n = list.filter(i => !i.checked).length;
  $('#listBadge').hidden = n === 0;
  $('#listBadge').textContent = n;
  $$('#list .row').forEach(attachSwipe);
}
function attachSwipe(row) {
  let startX = 0, dx = 0, moved = false;
  row.addEventListener('pointerdown', e => { startX = e.clientX; dx = 0; moved = false; row.style.transition = 'none'; row.setPointerCapture(e.pointerId); });
  row.addEventListener('pointermove', e => { dx = e.clientX - startX; if (dx < 0) { row.style.transform = `translateX(${dx}px)`; if (dx < -8) moved = true; } });
  row.addEventListener('pointerup', () => {
    const li = row.closest('.item');
    row.style.transition = 'transform .22s cubic-bezier(.32,.72,0,1)';
    if (dx < -row.offsetWidth * 0.35) {
      row.style.transform = 'translateX(-105%)';
      setTimeout(() => deleteItem(li.dataset.id), 180);
    } else {
      row.style.transform = '';
      setTimeout(() => { row.style.transition = 'none'; }, 220);
    }
  });
  row.addEventListener('click', () => {
    if (moved) { moved = false; return; }
    const it = list.find(i => i.id === row.closest('.item').dataset.id);
    it.checked = !it.checked;
    it.checkedAt = it.checked ? Date.now() : 0;
    DB.set('mise.list', list);
    renderList();
  });
}
function deleteItem(id) {
  const idx = list.findIndex(i => i.id === id);
  if (idx < 0) return;
  const [gone] = list.splice(idx, 1);
  DB.set('mise.list', list); renderList();
  toast(`Removed ${gone.name}`, 'Undo', () => { list.splice(idx, 0, gone); DB.set('mise.list', list); renderList(); });
}
function purgeOld() {
  const before = list.length;
  list = list.filter(i => !(i.checked && Date.now() - (i.checkedAt || 0) > PURGE_MS));
  if (list.length !== before) { DB.set('mise.list', list); renderList(); }
}

/* ── Composer (the + button) ── */
function openComposer() { $('#fab').hidden = true; $('#composer').hidden = false; $('#cName').focus(); }
function closeComposer() { $('#composer').hidden = true; $('#fab').hidden = false; }

/* ── Toast ── */
let toastTimer;
function toast(msg, actionLabel, actionFn) {
  const t = $('#toast'), act = $('#toastAct');
  $('#toastMsg').textContent = msg;
  act.hidden = !actionLabel; act.textContent = actionLabel || '';
  act.onclick = () => { t.classList.remove('show'); actionFn?.(); };
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 4200);
}

/* ── Tabs ── */
function switchTab(name) {
  $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.view === name));
  $$('.view').forEach(v => v.classList.toggle('active', v.id === `view-${name}`));
  if (name === 'saved') renderSaved();
  if (name === 'list') renderList();
  window.scrollTo({ top: 0 });
}

/* ── Wiring ─ */
$('#searchForm').addEventListener('submit', e => { e.preventDefault(); runSearch($('#q').value); });
$('#segRecipes').addEventListener('click', () => setMode('recipes'));
$('#segVideos').addEventListener('click', () => setMode('videos'));
$('#chips').addEventListener('click', e => {
  if (!e.target.classList.contains('chip')) return;
  $('#q').value = e.target.textContent; runSearch(e.target.textContent);
});

// Unified click handler for the grid
$('#results').addEventListener('click', e => {
  const card = e.target.closest('.card'); if (!card) return;
  const id = card.dataset.id;
  const type = card.dataset.type;
  
  if (e.target.closest('[data-bmk]')) { 
    toggleSave(resultsById[id]); 
    return; 
  }
  openDetail(id, type);
});

// Unified click handler for saved grid
$('#savedGrid').addEventListener('click', e => {
  const card = e.target.closest('.card'); if (!card) return;
  const id = card.dataset.id;
  const type = card.dataset.type;
  
  if (e.target.closest('[data-bmk]')) { 
    toggleSave(resultsById[id] || saved.find(s => s.id === id)); 
    return; 
  }
  openDetail(id, type);
});

$('#dIng').addEventListener('click', e => {
  const li = e.target.closest('.ing'); if (!li || !li.dataset.i) return;
  const i = +li.dataset.i;
  selection.has(i) ? selection.delete(i) : selection.add(i);
  renderIngredients();
});
$('#addSel').addEventListener('click', addSelectionToList);

// Play button inside standard recipe sheet (if it has a YouTube link)
$('#dPlay').addEventListener('click', () => {
  const url = current?.strYoutube;
  if (!url) return toast('No video for this recipe');
  const id = url.match(/v=([\w-]+)/)?.[1] || url.match(/youtu\.be\/([\w-]+)/)?.[1];
  if (id) openDetail(id, 'video');
});

$$('[data-close]').forEach(el => el.addEventListener('click', closeSheet));
$$('.tab').forEach(t => t.addEventListener('click', () => switchTab(t.dataset.view)));
$('#clearDone').addEventListener('click', () => {
  const done = list.filter(i => i.checked);
  if (!done.length) return toast('Nothing checked yet');
  const prev = [...list];
  list = list.filter(i => !i.checked);
  DB.set('mise.list', list); renderList();
  toast(`Cleared ${done.length} item${done.length > 1 ? 's' : ''}`, 'Undo', () => { list = prev; DB.set('mise.list', list); renderList(); });
});
$('#fab').addEventListener('click', openComposer);
$('#cClose').addEventListener('click', closeComposer);
$('#composer').addEventListener('submit', e => {
  e.preventDefault();
  const name = $('#cName').value.trim();
  if (!name) return;
  list.push({ id: 'm' + Date.now(), name, qty: $('#cQty').value.trim(), src: 'Manual', checked: false, checkedAt: 0 });
  DB.set('mise.list', list); renderList();
  $('#cName').value = ''; $('#cQty').value = ''; $('#cName').focus();
  toast(`Added ${name}`);
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if ($('#sheet').classList.contains('open')) closeSheet();
  else if (!$('#composer').hidden) closeComposer();
});

/* ── PWA ── */
let deferredInstall;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; $('#installBtn').hidden = false; });
$('#installBtn').addEventListener('click', async () => { deferredInstall?.prompt(); $('#installBtn').hidden = true; });
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js');

/* ── Init ── */
renderChips(); renderSaved(); renderList(); purgeOld();
setInterval(purgeOld, 60000);
