/* =========================================================
   Recettes & Planning - Vanilla JS
   - Déconnecté : LocalStorage
   - Connecté : Supabase (1 utilisateur = ses recettes + son planning)
   + Import via backend (http://localhost:3000/api/import)
   + Auth Google via Supabase (PKCE)
   ========================================================= */

// ===== SUPABASE CONFIG =====
const SUPABASE_URL = "https://zmeovdogpxcrokdyvtqp.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InptZW92ZG9ncHhjcm9rZHl2dHFwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Njc2MjU3MDcsImV4cCI6MjA4MzIwMTcwN30.fYdwSJuYZhyEBRmduKcR4FPrhiTr5X5MbuAdrSuUELs"; // Project Settings > API > anon public

const supa = window.supabase?.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    flowType: "pkce",
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: true
  }
});

if (!supa) console.error("Supabase JS non chargé. Vérifie index.html: supabase-js doit être avant app.js");

// ===== APP CONFIG =====
const LS_RECIPES = "rp_recipes_v1";
const LS_PLANNING = "rp_planning_v1";
const IMPORT_API_URL = "https://recettes-planner-backend.onrender.com/api/import";

/** @typedef {{id:string,title:string,time:string,category:string,imageUrl:string,ingredients:string[],steps:string[],sourceUrl:string,createdAt:number,updatedAt:number}} Recipe */
/** @typedef {{weekKey:string, slots: Record<string, {lunch:string|null, dinner:string|null}>}} Planning */

const DAYS = ["Lundi","Mardi","Mercredi","Jeudi","Vendredi","Samedi","Dimanche"];

const el = (id) => document.getElementById(id);
const qs = (sel, root=document) => root.querySelector(sel);
const qsa = (sel, root=document) => Array.from(root.querySelectorAll(sel));

// Évite les doubles initialisations quand Live Server fait un reload à chaud
if (!window.__RP_BOOTSTRAP__) {
  window.__RP_BOOTSTRAP__ = { initDone:false };
}

function uidLocal(){
  return Math.random().toString(16).slice(2) + Date.now().toString(16);
}
function safeTrim(v){ return (v ?? "").toString().trim(); }

// Normalise une URL pour éviter les doublons (retire www, hash, tracking)
function canonicalizeUrl(url){
  const raw = safeTrim(url);
  if(!raw) return "";
  try{
    const u = new URL(raw);
    u.hash = "";
    const toDrop = [
      "utm_source","utm_medium","utm_campaign","utm_term","utm_content",
      "fbclid","gclid","mc_cid","mc_eid"
    ];
    toDrop.forEach(k => u.searchParams.delete(k));
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, "");
    if(u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/,"");
    return u.toString();
  }catch{
    return raw;
  }
}

function findLocalRecipeBySource(sourceUrl){
  const key = canonicalizeUrl(sourceUrl).toLowerCase();
  if(!key) return null;
  return recipes.find(r => canonicalizeUrl(r.sourceUrl || "").toLowerCase() === key) || null;
}
function parseLines(text){
  return safeTrim(text).split("\n").map(s => s.trim()).filter(Boolean);
}
function escapeHtml(s){
  return (s ?? "")
    .replaceAll("&","&amp;")
    .replaceAll("<","&lt;")
    .replaceAll(">","&gt;")
    .replaceAll('"',"&quot;")
    .replaceAll("'","&#039;");
}
function isUuid(v){
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v || "");
}

// =========================
// LocalStorage fallback
// =========================
function loadRecipesLocal(){
  try{
    const raw = localStorage.getItem(LS_RECIPES);
    if(!raw) return seedRecipesLocal();
    const arr = JSON.parse(raw);
    if(!Array.isArray(arr)) return seedRecipesLocal();
    return arr;
  }catch{
    return seedRecipesLocal();
  }
}
function saveRecipesLocal(recipes){
  localStorage.setItem(LS_RECIPES, JSON.stringify(recipes));
}
function seedRecipesLocal(){
  const now = Date.now();
  const demo = [
    {
      id: uidLocal(),
      title: "Poulet basquaise",
      time: "45 min",
      category: "Plat",
      imageUrl: "",
      ingredients: ["4 morceaux de poulet", "1 poivron rouge", "1 poivron vert", "1 oignon", "400g tomates", "Ail, sel, poivre"],
      steps: ["Faire revenir l’oignon et l’ail.", "Ajouter les poivrons.", "Dorer le poulet.", "Ajouter tomates, mijoter 30 min."],
      sourceUrl: "",
      createdAt: now,
      updatedAt: now
    },
    {
      id: uidLocal(),
      title: "Crêpes faciles",
      time: "20 min",
      category: "Dessert",
      imageUrl: "",
      ingredients: ["250g farine", "3 œufs", "500ml lait", "1 pincée de sel", "1 c.s sucre (optionnel)"],
      steps: ["Mélanger farine + œufs.", "Ajouter le lait progressivement.", "Laisser reposer 10 min.", "Cuire à la poêle."],
      sourceUrl: "",
      createdAt: now,
      updatedAt: now
    }
  ];
  saveRecipesLocal(demo);
  return demo;
}

function getWeekKey(date = new Date()){
  const d = new Date(date);
  d.setHours(0,0,0,0);
  const day = (d.getDay() + 6) % 7; // 0=Mon ... 6=Sun
  d.setDate(d.getDate() - day);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth()+1).padStart(2,"0");
  const dd = String(d.getDate()).padStart(2,"0");
  return `${yyyy}-${mm}-${dd}`;
}

// Helpers dates (planning)
function weekStartDateFromKey(weekKey){
  // weekKey = YYYY-MM-DD (lundi)
  const [y,m,d] = (weekKey || "").split("-").map(n => parseInt(n,10));
  if(!y || !m || !d) return null;
  const dt = new Date(y, m-1, d);
  dt.setHours(0,0,0,0);
  return dt;
}

function addDays(date, days){
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

function formatFrDateShort(date){
  // dd/mm
  const dd = String(date.getDate()).padStart(2,"0");
  const mm = String(date.getMonth()+1).padStart(2,"0");
  return `${dd}/${mm}`;
}

function getISOWeekNumber(date){
  // ISO week number
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  // Thursday in current week decides the year.
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(),0,1));
  const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1)/7);
  return weekNo;
}

function dayDateForPlanning(weekKey, dayName){
  const start = weekStartDateFromKey(weekKey);
  if(!start) return null;
  const idx = DAYS.indexOf(dayName);
  if(idx < 0) return null;
  return addDays(start, idx);
}
function createEmptyPlanning(weekKey){
  const p = { weekKey, slots: {} };
  for(const d of DAYS) p.slots[d] = { lunch: null, dinner: null };
  return p;
}
function loadPlanningLocal(){
  const weekKey = getWeekKey();
  try{
    const raw = localStorage.getItem(LS_PLANNING);
    if(!raw){
      const p = createEmptyPlanning(weekKey);
      savePlanningLocal(p);
      return p;
    }
    const obj = JSON.parse(raw);
    if(!obj || obj.weekKey !== weekKey) {
      const p = createEmptyPlanning(weekKey);
      savePlanningLocal(p);
      return p;
    }
    if(!obj.slots) obj.slots = {};
    for(const d of DAYS){
      if(!obj.slots[d]) obj.slots[d] = {lunch:null, dinner:null};
      if(!("lunch" in obj.slots[d])) obj.slots[d].lunch = null;
      if(!("dinner" in obj.slots[d])) obj.slots[d].dinner = null;
    }
    return obj;
  }catch{
    const p = createEmptyPlanning(weekKey);
    savePlanningLocal(p);
    return p;
  }
}
function savePlanningLocal(planning){
  localStorage.setItem(LS_PLANNING, JSON.stringify(planning));
}

// =========================
// Supabase (multi-user)
// =========================
let currentUser = null;

function mapDbRecipeToApp(row){
  return {
    id: row.id,
    title: row.title || "",
    time: row.time || "",
    category: row.category || "Autre",
    imageUrl: row.image_url || "",
    ingredients: Array.isArray(row.ingredients) ? row.ingredients : (row.ingredients || []),
    steps: Array.isArray(row.steps) ? row.steps : (row.steps || []),
    sourceUrl: row.source_url || "",
    createdAt: row.created_at ? Date.parse(row.created_at) : Date.now(),
    updatedAt: row.updated_at ? Date.parse(row.updated_at) : Date.now()
  };
}
function mapAppRecipeToDb(r){
  return {
    title: r.title,
    time: r.time || null,
    category: r.category || null,
    image_url: r.imageUrl || null,
    ingredients: r.ingredients || [],
    steps: r.steps || [],
    source_url: r.sourceUrl || null
  };
}
async function dbLoadRecipes(){
  const { data, error } = await supa.from("recipes").select("*").order("updated_at", { ascending: false });
  if (error) throw error;
  return (data || []).map(mapDbRecipeToApp);
}

// Retourne la recette existante si une recette du même utilisateur a déjà la même source_url (normalisée)
async function dbFindRecipeBySourceUrl(sourceUrl){
  const src = canonicalizeUrl(sourceUrl);
  if(!src) return null;
  const { data, error } = await supa
    .from("recipes")
    .select("*")
    .eq("user_id", currentUser.id)
    .eq("source_url", src)
    .maybeSingle();
  if (error) throw error;
  return data ? mapDbRecipeToApp(data) : null;
}
async function dbUpsertRecipe(appRecipe){
  // si id local => insert, retourne l'UUID supabase
  if (!isUuid(appRecipe.id)) {
    const { data, error } = await supa
      .from("recipes")
      .insert({ user_id: currentUser.id, ...mapAppRecipeToDb(appRecipe) })
      .select("*")
      .single();
    if (error) throw error;
    return mapDbRecipeToApp(data);
  }

  const { data, error } = await supa
    .from("recipes")
    .upsert({ id: appRecipe.id, user_id: currentUser.id, ...mapAppRecipeToDb(appRecipe) })
    .select("*")
    .single();
  if (error) throw error;
  return mapDbRecipeToApp(data);
}
async function dbDeleteRecipe(id){
  const { error } = await supa.from("recipes").delete().eq("id", id);
  if (error) throw error;
}
async function dbLoadPlanning(weekKey){
  const { data, error } = await supa.from("planning").select("*").eq("week_key", weekKey).maybeSingle();
  if (error) throw error;
  if (!data) return null;

  const slots = data.slots || {};
  const p = { weekKey, slots: {} };
  for(const d of DAYS){
    const s = slots[d] || {};
    p.slots[d] = { lunch: s.lunch ?? null, dinner: s.dinner ?? null };
  }
  return p;
}
async function dbSavePlanning(planning){
  // IMPORTANT: le planning a une contrainte unique (user_id, week_key)
  // => préciser onConflict pour éviter les 409 (duplicate key)
  const { error } = await supa
    .from("planning")
    .upsert(
      { user_id: currentUser.id, week_key: planning.weekKey, slots: planning.slots },
      { onConflict: "user_id,week_key" }
    );
  if (error) throw error;
}

// migration simple : si DB vide, on pousse le local
async function maybeMigrateLocalToDb(){
  const dbR = await dbLoadRecipes();
  if (dbR.length === 0) {
    const local = loadRecipesLocal();
    for (const r of local) {
      try { await dbUpsertRecipe(r); } catch(_) {}
    }
  }

  const wk = getWeekKey();
  const dbP = await dbLoadPlanning(wk);
  if (!dbP) {
    const localP = loadPlanningLocal();
    try { await dbSavePlanning(localP.weekKey === wk ? localP : createEmptyPlanning(wk)); } catch(_) {}
  }
}

// =========================
// App state
// =========================
let recipes = loadRecipesLocal();
let planning = loadPlanningLocal();

let currentEditingRecipeId = null;
let currentDetailRecipeId = null;
let pickContext = null;

// =========================
// Tabs
// =========================
function setupTabs(){
  qsa(".tab").forEach(btn => {
    // .onclick évite d'empiler des listeners au hot reload
    btn.onclick = () => setTab(btn.dataset.tab);
  });
}
function setTab(tab){
  qsa(".tab").forEach(b => b.classList.toggle("is-active", b.dataset.tab === tab));
  qs(`[data-tab="planning"]`)?.setAttribute("aria-selected", tab === "planning" ? "true":"false");
  qs(`[data-tab="recipes"]`)?.setAttribute("aria-selected", tab === "recipes" ? "true":"false");
  el("tab-planning").classList.toggle("is-active", tab === "planning");
  el("tab-recipes").classList.toggle("is-active", tab === "recipes");
}

// =========================
// Auth UI
// =========================
function setAuthUI(user) {
  const loginBtn = el("btn-login-google");
  const logoutBtn = el("btn-logout");
  const status = el("auth-status");
  if (!loginBtn || !logoutBtn || !status) return;

  if (user) {
    loginBtn.classList.add("hidden");
    logoutBtn.classList.remove("hidden");
    status.textContent = "Connecté : " + (user.email || user.id);
  } else {
    loginBtn.classList.remove("hidden");
    logoutBtn.classList.add("hidden");
    status.textContent = "Non connecté";
  }
}

async function signInWithGoogle() {
  if (!supa) return alert("Supabase non chargé");

  const { error } = await supa.auth.signInWithOAuth({
    provider: "google",
    // ✅ stable (marche aussi si ton site est dans un sous-dossier)
    options: { redirectTo: window.location.origin + window.location.pathname }
  });

  if (error) alert("Erreur Google Login : " + error.message);
}

async function signOut() {
  if (!supa) return;

  const btn = el("btn-logout");
  if (btn) btn.disabled = true;

  try {
    // scope: 'local' = déconnexion du navigateur (suffisant ici)
    const { error } = await supa.auth.signOut({ scope: "local" });
    if (error) throw error;

    // (Sécurité) purge du token Supabase restant en localStorage
    try {
      const ref = new URL(SUPABASE_URL).hostname.split(".")[0];
      const prefix = `sb-${ref}-`;
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && k.startsWith(prefix)) localStorage.removeItem(k);
      }
    } catch {}

    // Nettoie le hash OAuth si présent
    if (window.location.hash && window.location.hash.includes("access_token=")) {
      history.replaceState(null, "", window.location.pathname + window.location.search);
    }

    // ✅ force UI + state immédiatement
    currentUser = null;
    setAuthUI(null);

    recipes = loadRecipesLocal();
    planning = loadPlanningLocal();
    renderRecipesList();
    renderPlanning();

    // Si, malgré tout, une session reste détectable, on force un reload propre
    setTimeout(async () => {
      try {
        const { data: { session } } = await supa.auth.getSession();
        if (session?.user) {
          window.location.replace(window.location.origin + window.location.pathname);
        }
      } catch {}
    }, 250);

  } catch (e) {
    console.error(e);
    alert("Erreur déconnexion : " + (e?.message || e));
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function loadAllForUser(){
  await maybeMigrateLocalToDb();
  recipes = await dbLoadRecipes();
  const wk = getWeekKey();
  planning = (await dbLoadPlanning(wk)) || createEmptyPlanning(wk);
  renderRecipesList();
  renderPlanning();
}

async function initAuth() {
  if (!supa) return;

  // .onclick évite d'empiler des listeners au hot reload
  const loginBtn = el("btn-login-google");
  const logoutBtn = el("btn-logout");
  if (loginBtn) loginBtn.onclick = signInWithGoogle;
  if (logoutBtn) logoutBtn.onclick = signOut;

  // ✅ 1) session initiale
  const { data: { session } } = await supa.auth.getSession();
  currentUser = session?.user || null;
  setAuthUI(currentUser);

  if (currentUser) {
    try { await loadAllForUser(); } catch (e) { console.error(e); }
  }

  // ✅ 2) événements auth (IMPORTANT: gérer SIGNED_OUT)
  // évite plusieurs subscriptions si hot reload
  try { window.__RP_BOOTSTRAP__?.authUnsub?.(); } catch {}
  const { data: authSub } = supa.auth.onAuthStateChange(async (event, session2) => {
    const user = session2?.user || null;
    currentUser = user;

    console.log("Auth event:", event, "user:", user?.email || null);
    setAuthUI(user);

    if (event === "SIGNED_IN") {
      try { await loadAllForUser(); } catch (e) { console.error(e); }
    }

    if (event === "SIGNED_OUT") {
      recipes = loadRecipesLocal();
      planning = loadPlanningLocal();
      renderRecipesList();
      renderPlanning();
    }

    // Nettoyage hash si jamais
    if ((event === "SIGNED_IN" || event === "TOKEN_REFRESHED") &&
        window.location.hash && window.location.hash.includes("access_token=")) {
      history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  });

  window.__RP_BOOTSTRAP__.authUnsub = () => {
    try { authSub?.subscription?.unsubscribe?.(); } catch {}
  };
}

// =========================
// Planning UI
// =========================
function renderSlotHtml(day, slotKey, label, recipe){
  const title = recipe ? recipe.title : "—";
  const has = !!recipe;

  return `
    <div class="slot">
      <div class="slot__left">
        <div class="slot__label">${escapeHtml(label)}</div>
        <div class="slot__value">${escapeHtml(title)}</div>
      </div>
      <div class="slot__actions">
        <button class="chip" data-pick="1" data-day="${escapeHtml(day)}" data-slot="${escapeHtml(slotKey)}">
          ${has ? "Changer" : "Choisir une recette"}
        </button>
        <button class="chip chip--danger" ${has ? "" : "disabled"} data-clear-slot="1" data-day="${escapeHtml(day)}" data-slot="${escapeHtml(slotKey)}" title="Vider">
          ✕
        </button>
      </div>
    </div>
  `;
}

function renderPlanning(){
  const container = el("planning-grid");
  container.innerHTML = "";

  const wkStart = weekStartDateFromKey(planning.weekKey) || new Date();
  const wkNum = getISOWeekNumber(wkStart);

  for(const day of DAYS){
    const slot = planning.slots[day] || {lunch:null, dinner:null};
    const lunchRecipe = slot.lunch ? recipes.find(r => r.id === slot.lunch) : null;
    const dinnerRecipe = slot.dinner ? recipes.find(r => r.id === slot.dinner) : null;

    const card = document.createElement("div");
    card.className = "day-card";

    const dte = dayDateForPlanning(planning.weekKey, day);
    const dateLabel = dte ? formatFrDateShort(dte) : "";
    card.innerHTML = `
      <div class="day-card__head">
        <div>${escapeHtml(day)}${dateLabel ? ` <span class="muted">• ${escapeHtml(dateLabel)}</span>` : ""}</div>
        <div class="muted small">Semaine ${escapeHtml(String(wkNum))} • du ${escapeHtml(planning.weekKey)}</div>
      </div>
      ${renderSlotHtml(day, "lunch", "Midi", lunchRecipe)}
      ${renderSlotHtml(day, "dinner", "Soir", dinnerRecipe)}
    `;
    container.appendChild(card);
  }

  qsa("[data-pick]").forEach(btn => {
    btn.onclick = () => openPickRecipe(btn.dataset.day, btn.dataset.slot);
  });
  qsa("[data-clear-slot]").forEach(btn => {
    btn.onclick = () => setPlanningSlot(btn.dataset.day, btn.dataset.slot, null);
  });
}

async function persistPlanning(){
  if (currentUser) {
    try { await dbSavePlanning(planning); }
    catch(e){ console.error(e); alert("Erreur sauvegarde planning (Supabase)."); }
  } else {
    savePlanningLocal(planning);
  }
}

function setPlanningSlot(day, slotKey, recipeIdOrNull){
  if(!planning.slots[day]) planning.slots[day] = {lunch:null, dinner:null};
  planning.slots[day][slotKey] = recipeIdOrNull;
  persistPlanning();
  renderPlanning();
}

// =========================
// Recipes UI
// =========================
function setupRecipesUI(){
  // .onclick évite d'empiler des listeners (hot reload)
  el("btn-add-recipe").onclick = () => openRecipeForm(null);
  el("btn-import").onclick = () => {
    if(!currentUser){
      alert("Mode invité : tes recettes sont sauvegardées uniquement sur cet appareil (navigateur). Pour les retrouver partout et éviter les doublons, connecte-toi avec Google.");
    }
    openModal("import");
  };
  el("search-input").oninput = () => renderRecipesList();

  el("btn-import-create").onclick = async () => {
    const url = safeTrim(el("import-url").value);
    if (!url) return alert("Colle une URL Marmiton (ou autre site) dans le champ.");

    const btn = el("btn-import-create");
    const oldText = btn.textContent;
    btn.textContent = "Import en cours…";
    btn.disabled = true;

    try {
      const resp = await fetch(IMPORT_API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url })
      });

      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) return alert(data?.error || "Import impossible (vérifie le lien / backend).");

      // Anti-doublon dès l'import : si la recette existe déjà (même URL),
      // on ouvre en mode "édition" et on remplace les champs.
      const src = canonicalizeUrl(data.sourceUrl || url);
      const existing = src ? findLocalRecipeBySource(src) : null;

      closeModal("import");
      openRecipeForm(existing ? existing.id : null);

      el("rf-title").value = data.title || existing?.title || "";
      el("rf-time").value = data.time || existing?.time || "";
      el("rf-category").value = data.category || existing?.category || "Plat";
      el("rf-image").value = data.imageUrl || existing?.imageUrl || "";
      el("rf-ingredients").value = (data.ingredients || existing?.ingredients || []).join("\n");
      el("rf-steps").value = (data.steps || existing?.steps || []).join("\n");
      el("rf-sourceUrl").value = src;

      if(existing){
        alert("Recette déjà présente : on l’ouvre pour mise à jour.");
      }
      if (!el("rf-title").value) el("rf-title").focus();
    } catch (e) {
      alert("Erreur réseau : le serveur d'import est-il démarré sur http://localhost:3000 ?");
    } finally {
      btn.textContent = oldText;
      btn.disabled = false;
    }
  };
}

function renderRecipesList(){
  const list = el("recipes-list");
  const q = safeTrim(el("search-input").value).toLowerCase();

  const filtered = recipes
    .slice()
    .sort((a,b) => (b.updatedAt||0) - (a.updatedAt||0))
    .filter(r => !q || (`${r.title} ${r.category} ${r.time}`.toLowerCase().includes(q)));

  list.innerHTML = "";

  if(filtered.length === 0){
    list.innerHTML = `<div class="muted">Aucune recette. Clique sur “Ajouter” pour en créer une.</div>`;
    return;
  }

  for(const r of filtered){
    const card = document.createElement("div");
    card.className = "recipe-card";
    card.dataset.id = r.id;

    const thumb = document.createElement("div");
    thumb.className = "recipe-thumb";
    if(r.imageUrl){
      const img = document.createElement("img");
      img.alt = r.title;
      img.src = r.imageUrl;
      thumb.appendChild(img);
    }else{
      thumb.textContent = "RECETTE";
    }

    const body = document.createElement("div");
    body.className = "recipe-body";
    body.innerHTML = `
      <h3 class="recipe-title">${escapeHtml(r.title)}</h3>
      <div class="recipe-meta">
        <span class="pill">${escapeHtml(r.category || "Autre")}</span>
        <span class="pill pill--soft">${escapeHtml(r.time || "—")}</span>
      </div>
      <div class="muted small" style="margin-top:8px;">
        ${escapeHtml((r.ingredients?.length || 0) + " ingrédients")} • ${escapeHtml((r.steps?.length || 0) + " étapes")}
      </div>
    `;

    card.appendChild(thumb);
    card.appendChild(body);
    card.addEventListener("click", () => openRecipeDetail(r.id));
    list.appendChild(card);
  }
}

// =========================
// Modals
// =========================
function setupModals(){
  const overlay = el("modal-overlay");
  overlay.onclick = closeAllModals;

  qsa("[data-close]").forEach(btn => {
    btn.onclick = () => closeModal(btn.dataset.close);
  });

  el("btn-save-recipe").onclick = onSaveRecipe;

  el("btn-edit-recipe").onclick = () => {
    if(!currentDetailRecipeId) return;
    closeModal("recipe-detail");
    openRecipeForm(currentDetailRecipeId);
  };

  el("btn-delete-recipe").onclick = () => {
    if(!currentDetailRecipeId) return;
    deleteRecipe(currentDetailRecipeId);
  };

  el("btn-add-to-planning").onclick = () => {
    if(!currentDetailRecipeId) return;
    openPickTargetForRecipe(currentDetailRecipeId);
  };

  el("pick-search").oninput = renderPickList;

  el("btn-clear-slot").onclick = () => {
    if(!pickContext) return;
    setPlanningSlot(pickContext.day, pickContext.slot, null);
    closeModal("pick-recipe");
  };
}

function openModal(which){
  el("modal-overlay").classList.remove("hidden");
  el("modal-overlay").setAttribute("aria-hidden", "false");

  const map = {
    "recipe-form": "modal-recipe-form",
    "recipe-detail": "modal-recipe-detail",
    "pick-recipe": "modal-pick-recipe",
    "import": "modal-import"
  };
  el(map[which]).classList.remove("hidden");
}

function closeModal(which){
  const map = {
    "recipe-form": "modal-recipe-form",
    "recipe-detail": "modal-recipe-detail",
    "pick-recipe": "modal-pick-recipe",
    "import": "modal-import"
  };
  el(map[which]).classList.add("hidden");

  const anyOpen = ["modal-recipe-form","modal-recipe-detail","modal-pick-recipe","modal-import"]
    .some(id => !el(id).classList.contains("hidden"));

  if(!anyOpen){
    el("modal-overlay").classList.add("hidden");
    el("modal-overlay").setAttribute("aria-hidden", "true");
  }
}

function closeAllModals(){
  ["recipe-form","recipe-detail","pick-recipe","import"].forEach(closeModal);
}

// =========================
// Recipe CRUD
// =========================
function openRecipeForm(recipeIdOrNull){
  currentEditingRecipeId = recipeIdOrNull;

  const isEdit = !!recipeIdOrNull;
  el("recipe-form-title").textContent = isEdit ? "Modifier la recette" : "Ajouter une recette";

  el("rf-title").value = "";
  el("rf-time").value = "";
  el("rf-category").value = "Plat";
  el("rf-image").value = "";
  el("rf-ingredients").value = "";
  el("rf-steps").value = "";
  el("rf-sourceUrl").value = "";

  if(isEdit){
    const r = recipes.find(x => x.id === recipeIdOrNull);
    if(r){
      el("rf-title").value = r.title || "";
      el("rf-time").value = r.time || "";
      el("rf-category").value = r.category || "Plat";
      el("rf-image").value = r.imageUrl || "";
      el("rf-ingredients").value = (r.ingredients || []).join("\n");
      el("rf-steps").value = (r.steps || []).join("\n");
      el("rf-sourceUrl").value = r.sourceUrl || "";
    }
  }

  openModal("recipe-form");
  setTimeout(() => el("rf-title").focus(), 50);
}

async function onSaveRecipe(){
  const title = safeTrim(el("rf-title").value);
  if(!title){ alert("Le titre est obligatoire."); el("rf-title").focus(); return; }

  const time = safeTrim(el("rf-time").value);
  const category = safeTrim(el("rf-category").value) || "Autre";
  const imageUrl = safeTrim(el("rf-image").value);
  const ingredients = parseLines(el("rf-ingredients").value);
  const steps = parseLines(el("rf-steps").value);
  // Normalise la source (utile pour anti-doublons)
  const sourceUrl = canonicalizeUrl(safeTrim(el("rf-sourceUrl").value));

  const now = Date.now();
  let appRecipe;
  let infoMsg = "";

  // Anti-doublon par URL source
  if(!currentEditingRecipeId && sourceUrl){
    if(currentUser){
      try{
        const existing = await dbFindRecipeBySourceUrl(sourceUrl);
        if(existing){
          currentEditingRecipeId = existing.id;
          infoMsg = "Cette recette existe déjà : on a fait une mise à jour.";
        }
      }catch(e){
        // si ça échoue, on ne bloque pas la sauvegarde
        console.warn("dbFindRecipeBySourceUrl failed", e);
      }
    } else {
      const existing = findLocalRecipeBySource(sourceUrl);
      if(existing){
        currentEditingRecipeId = existing.id;
        infoMsg = "Cette recette existe déjà : on a fait une mise à jour (mode invité).";
      }
    }
  }

  if(currentEditingRecipeId){
    const idx = recipes.findIndex(r => r.id === currentEditingRecipeId);
    if(idx >= 0){
      recipes[idx] = { ...recipes[idx], title, time, category, imageUrl, ingredients, steps, sourceUrl, updatedAt: now };
      appRecipe = recipes[idx];
    }
  } else {
    appRecipe = { id: uidLocal(), title, time, category, imageUrl, ingredients, steps, sourceUrl, createdAt: now, updatedAt: now };
    recipes.push(appRecipe);
  }

  try{
    if (currentUser) {
      const oldId = appRecipe.id;
      const saved = await dbUpsertRecipe(appRecipe);

      // ✅ si on insère une recette (ancien id local), il faut remplacer correctement
      const idx = recipes.findIndex(r => r.id === oldId);
      if(idx >= 0) recipes[idx] = saved;
      else recipes.unshift(saved);

      // ✅ si le planning pointait vers l'ancien id local, on le remappe
      if(!isUuid(oldId) && saved.id && oldId !== saved.id){
        for(const d of DAYS){
          const s = planning?.slots?.[d];
          if(!s) continue;
          if(s.lunch === oldId) s.lunch = saved.id;
          if(s.dinner === oldId) s.dinner = saved.id;
        }
      }

    } else {
      saveRecipesLocal(recipes);
    }
  }catch(e){
    console.error(e);
    alert("Erreur sauvegarde recette (Supabase). Vérifie SQL/RLS.");
    return;
  }

  closeModal("recipe-form");
  renderRecipesList();
  renderPlanning();

  if(infoMsg) alert(infoMsg);
}

function openRecipeDetail(recipeId){
  const r = recipes.find(x => x.id === recipeId);
  if(!r) return;

  currentDetailRecipeId = recipeId;

  el("rd-title").textContent = r.title || "Recette";
  el("rd-category").textContent = r.category || "Autre";
  el("rd-time").textContent = r.time || "—";

  const imgWrap = el("rd-image");
  imgWrap.innerHTML = "";
  if(r.imageUrl){
    const img = document.createElement("img");
    img.alt = r.title;
    img.src = r.imageUrl;
    imgWrap.appendChild(img);
  }

  const src = el("rd-source");
  if(r.sourceUrl){ src.classList.remove("hidden"); src.href = r.sourceUrl; }
  else { src.classList.add("hidden"); src.removeAttribute("href"); }

  const ing = el("rd-ingredients");
  ing.innerHTML = "";
  (r.ingredients || []).forEach(item => { const li = document.createElement("li"); li.textContent = item; ing.appendChild(li); });

  const st = el("rd-steps");
  st.innerHTML = "";
  (r.steps || []).forEach(item => { const li = document.createElement("li"); li.textContent = item; st.appendChild(li); });

  openModal("recipe-detail");
}

async function deleteRecipe(recipeId){
  const r = recipes.find(x => x.id === recipeId);
  if(!r) return;
  if(!confirm(`Supprimer la recette "${r.title}" ?`)) return;

  try{
    if (currentUser && isUuid(recipeId)) await dbDeleteRecipe(recipeId);
  }catch(e){
    console.error(e);
    alert("Erreur suppression recette (Supabase).");
    return;
  }

  recipes = recipes.filter(x => x.id !== recipeId);

  for(const day of DAYS){
    const slot = planning.slots[day];
    if(!slot) continue;
    if(slot.lunch === recipeId) slot.lunch = null;
    if(slot.dinner === recipeId) slot.dinner = null;
  }

  if (currentUser) await persistPlanning();
  else { saveRecipesLocal(recipes); savePlanningLocal(planning); }

  closeModal("recipe-detail");
  renderRecipesList();
  renderPlanning();
}

// =========================
// Pick planning
// =========================
function openPickRecipe(day, slot){
  pickContext = {day, slot};
  el("pick-title").textContent = `Choisir une recette • ${day} • ${slot === "lunch" ? "Midi" : "Soir"}`;
  el("pick-search").value = "";
  renderPickList();
  openModal("pick-recipe");
}

function renderPickList(){
  const list = el("pick-list");
  const q = safeTrim(el("pick-search").value).toLowerCase();

  const filtered = recipes
    .slice()
    .sort((a,b) => (b.updatedAt||0) - (a.updatedAt||0))
    .filter(r => !q || (`${r.title} ${r.category} ${r.time}`.toLowerCase().includes(q)));

  list.innerHTML = "";
  if(filtered.length === 0){
    list.innerHTML = `<div class="muted">Aucune recette à afficher.</div>`;
    return;
  }

  for(const r of filtered){
    const row = document.createElement("div");
    row.className = "pick-item";
    row.innerHTML = `
      <div class="pick-item__title">${escapeHtml(r.title)}</div>
      <div class="pick-item__meta">
        <span class="pill">${escapeHtml(r.category || "Autre")}</span>
        <span class="pill pill--soft">${escapeHtml(r.time || "—")}</span>
      </div>
    `;
    row.addEventListener("click", () => {
      if(!pickContext) return;
      setPlanningSlot(pickContext.day, pickContext.slot, r.id);
      closeModal("pick-recipe");
    });
    list.appendChild(row);
  }
}

function openPickTargetForRecipe(recipeId){
  const day = prompt(`Ajouter au planning : quel jour ?\n${DAYS.join(", ")}`, "Lundi");
  if(!day || !DAYS.includes(day)) return;

  const slot = prompt(`Midi ou Soir ? (tape "Midi" ou "Soir")`, "Midi");
  if(!slot) return;

  const slotKey = slot.toLowerCase().includes("soir") ? "dinner" : "lunch";
  setPlanningSlot(day, slotKey, recipeId);
  closeModal("recipe-detail");
  setTab("planning");
}

// =========================
// Export ICS (planning)
// =========================
function ensureIcsExportButton(){
  // Si l'HTML ne contient pas de bouton, on le crée en bas de l'onglet planning.
  let btn = document.getElementById("btn-export-ics");
  if(btn) return btn;

  const planningTab = document.getElementById("tab-planning");
  if(!planningTab) return null;

  const wrap = document.createElement("div");
  wrap.className = "ics-export";
  wrap.innerHTML = `
    <button class="btn" id="btn-export-ics">📅 Exporter en .ics</button>
    <div class="muted small" style="margin-top:6px;">Compatible Google Agenda, iPhone, Outlook…</div>
  `;
  planningTab.appendChild(wrap);
  return wrap.querySelector("#btn-export-ics");
}

function pad2(n){ return String(n).padStart(2,"0"); }
function icsDateTimeLocal(d, hh, mm){
  const y = d.getFullYear();
  const m = pad2(d.getMonth()+1);
  const da = pad2(d.getDate());
  const h = pad2(hh);
  const mi = pad2(mm);
  return `${y}${m}${da}T${h}${mi}00`;
}
function icsEscape(text){
  return (text ?? "").toString()
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

function buildIcs(){
  const wkStart = weekStartDateFromKey(planning.weekKey);
  if(!wkStart) return null;

  const lines = [];
  lines.push("BEGIN:VCALENDAR");
  lines.push("VERSION:2.0");
  lines.push("PRODID:-//Recettes Planner//FR");
  lines.push("CALSCALE:GREGORIAN");

  const now = new Date();
  const dtstamp = icsDateTimeLocal(now, now.getHours(), now.getMinutes());

  for(let i=0;i<7;i++){
    const day = DAYS[i];
    const d = new Date(wkStart);
    d.setDate(wkStart.getDate()+i);

    const slot = planning.slots?.[day];
    if(!slot) continue;

    const addEvent = (recipeId, label, hh, mm) => {
      if(!recipeId) return;
      const r = recipes.find(x => x.id === recipeId);
      const title = r?.title ? r.title : label;

      const uid = `${recipeId}-${planning.weekKey}-${label}@recettes-planner`;
      const dtstart = icsDateTimeLocal(d, hh, mm);
      const dtend = icsDateTimeLocal(d, hh+1, mm);

      lines.push("BEGIN:VEVENT");
      lines.push(`UID:${icsEscape(uid)}`);
      lines.push(`DTSTAMP:${dtstamp}`);
      lines.push(`DTSTART:${dtstart}`);
      lines.push(`DTEND:${dtend}`);
      lines.push(`SUMMARY:${icsEscape(title)}`);
      if(r?.sourceUrl) lines.push(`URL:${icsEscape(r.sourceUrl)}`);
      lines.push("END:VEVENT");
    };

    addEvent(slot.lunch, "Déjeuner", 12, 0);
    addEvent(slot.dinner, "Dîner", 19, 0);
  }

  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}

function downloadIcs(){
  const ics = buildIcs();
  if(!ics) return alert("Planning non disponible.");

  const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
  const a = document.createElement("a");
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = `planning-semaine-${planning.weekKey}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function setupIcsExport(){
  const btn = ensureIcsExportButton();
  if(!btn) return;
  btn.onclick = downloadIcs;
}

// =========================
// Init / UX
// =========================
function bindGlobalEsc(){
  window.addEventListener("keydown", (e) => { if(e.key === "Escape") closeAllModals(); });
}
function bindCloseOnButtons(){
  document.addEventListener("click", (e) => {
    const t = e.target;
    if(t && t.matches && t.matches("button[disabled]")){
      e.preventDefault();
      e.stopPropagation();
    }
  });
}

function init(){
  // Ne s'exécute qu'une seule fois (utile si Live Server réinjecte le script)
  if (window.__RP_BOOTSTRAP__?.initDone) return;
  if (window.__RP_BOOTSTRAP__) window.__RP_BOOTSTRAP__.initDone = true;

  setupTabs();
  setupRecipesUI();
  setupModals();
  setupIcsExport();
  bindGlobalEsc();
  bindCloseOnButtons();

  renderPlanning();
  renderRecipesList();
  setTab("planning");

  initAuth();
}

// Important: init après chargement complet du DOM
window.addEventListener("DOMContentLoaded", init);
