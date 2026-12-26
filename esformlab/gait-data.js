// ════════════════════════════════════════════════════════════════
// Gait data + ranges + sex-card helpers for esFormLab.
//
// Extracted from the main esformlab/index.html inline <script>.
// Owns the static data tables (DEFAULTS, METRIC_BIO, PHASE_DEFS,
// PHASE_GROUPS, SUMMARY_COL_ORDER, GROUP_STARTS, METRIC_ROWS,
// PHASE_METRICS), the optional-front-clip state and helpers
// (eflNoFront, eflActivePhaseDefs, eflPhaseNum, eflActivePhaseGroups,
// eflPhaseCopy), plus the range/stats lookup helpers (getRange,
// positionLabel, positionSymbol, getRangeStats, getCombinedStats,
// eflLiveStats, getPooledStats, isRelevant), pose-detection constants (LEFT_KPS,
// RIGHT_KPS, MIN_CONF, SKELETON, MIN_N, EFL_POOLED_PER_SESSION, eflEntrySessions), and the sex-card UI
// helpers (setSex, updateRangesStatus). State (liveRanges,
// selectedSex) becomes window-global so the rest of the inline
// script can still read it.
//
// Referenced globals that stay in the main inline script:
// updateSummaryCol (in report-render.js), phases, the DOM.
// ════════════════════════════════════════════════════════════════

// A range is reliable from MIN_N reference SESSIONS (not values). A pooled entry
// (computed_ranges .pooled: L and R together) holds up to EFL_POOLED_PER_SESSION values
// per session.
const MIN_N = 5;
const EFL_POOLED_PER_SESSION = 2;

// -- Ranges state --
const liveRanges = { male: null, female: null, combined: null };
let selectedSex  = null; // 'male' | 'female' | null

// Hardcoded defaults
// Hip angles (lHip, rHip, plantHip, leadHip, trailHip) are the unsigned trunk-thigh angle
// from calcAngle, so they never exceed 180: their bands stop there.
const DEFAULTS = {
  trunk: {green:[5,20],   warn:[-10,30]},
  lKnee: {green:[120,175],warn:[90,185]},
  rKnee: {green:[120,175],warn:[90,185]},
  lHip:  {green:[140,180],warn:[110,180]},
  rHip:  {green:[140,180],warn:[110,180]},
  lElbow:{green:[50,110], warn:[20,130]},
  rElbow:{green:[50,110], warn:[20,130]},
  // Foot offsets: the default band is centred on 0.05 with SD 0.15 (mean = green midpoint,
  // SD = green width / 3), so overstriding with no reliable reference data flags a lead foot
  // above +0.20 torso heights as mild and above +0.35 as notable. The foot-strike leadFoot
  // row is drawn against that same mean and SD (eflGradedBaseline), so it reads "Above
  // range" above +0.20, where the mild grade starts.
  lFoot: {green:[-0.175,0.275],warn:[-0.4,0.5]},
  rFoot: {green:[-0.175,0.275],warn:[-0.4,0.5]},
  plantKnee: {green:[120,175], warn:[90,185]},
  plantHip: {green:[140,180], warn:[110,180]},
  leadKnee: {green:[120,175], warn:[90,185]},
  leadHip: {green:[140,180], warn:[110,180]},
  leadFoot: {green:[-0.175,0.275], warn:[-0.4,0.5]},
  trailHip: {green:[140,180], warn:[110,180]},
  nearElbow: {green:[50,110], warn:[20,130]},
};

// leadFoot at foot strike is graded for overstriding against one pooled baseline
// (getPooledStats: L and R together, this sex, else both sexes, else the default). Its row
// label and bell curve use that same baseline, with green = mean +/- SD and warn =
// mean +/- 2 SD (the way computed_ranges builds its bands), so "Above range" on that row
// means exactly z > 1, a mild overstriding grade, and the two never disagree on screen.
function eflGradedBaseline(phaseKey, metricKey) {
  if (metricKey !== 'leadFoot' || (phaseKey !== 'l_foot' && phaseKey !== 'r_foot')) return null;
  return getPooledStats('leadFoot');
}

function getRange(phaseKey, metricKey) {
  var p = eflGradedBaseline(phaseKey, metricKey);
  if (p) {
    return {green:[p.mean - p.sd, p.mean + p.sd], warn:[p.mean - 2 * p.sd, p.mean + 2 * p.sd], source:p.source, n:p.n};
  }
  var sexRanges = selectedSex ? liveRanges[selectedSex] : null;
  if (sexRanges) {
    var r = sexRanges[phaseKey] ? sexRanges[phaseKey][metricKey] : null;
    if (r && r.reliable && r.n >= MIN_N && r.green && r.warn) {
      return {green:r.green, warn:r.warn, source:'live', n:r.n};
    }
  }
  var d = DEFAULTS[metricKey] || {green:[0,0],warn:[0,0]};
  return {green:d.green, warn:d.warn, source:'default', n:0};
}

function positionLabel(val, metricKey, phaseKey) {
  if (val===undefined||val===null||!isFinite(val)) return '';
  var rng = getRange(phaseKey||'mid', metricKey||'trunk');
  var green = rng.green;
  if (val>=green[0]&&val<=green[1]) return 'Within range';
  if (val<green[0]) return 'Below range';
  return 'Above range';
}
function positionSymbol(val, metricKey, phaseKey) {
  var p = positionLabel(val, metricKey, phaseKey);
  if (p==='Within range') return '\u25b8';
  if (p==='Below range')  return '\u25be';
  if (p==='Above range')  return '\u25b4';
  return '';
}

// -- Biomechanical descriptions per metric --
const METRIC_BIO = {
  trunk:  'Trunk lean affects load transfer to the glutes and braking force at foot strike. A moderate forward lean is typical of efficient running.',
  lKnee:  'Left knee angle reflects shock absorption at contact and drive during push-off. It varies significantly by gait phase.',
  rKnee:  'Right knee angle reflects shock absorption at contact and drive during push-off. It varies significantly by gait phase.',
  lHip:   'Left hip angle: the angle between the trunk and the left thigh. 180\u00b0 means the thigh is in line with the trunk; a smaller angle means the thigh is further in front of or behind that line.',
  rHip:   'Right hip angle: the angle between the trunk and the right thigh. 180\u00b0 means the thigh is in line with the trunk; a smaller angle means the thigh is further in front of or behind that line.',
  lElbow: 'Left elbow angle reflects arm carriage. A compact arm swing reduces rotational energy cost and helps maintain cadence.',
  rElbow: 'Right elbow angle reflects arm carriage. A compact arm swing reduces rotational energy cost and helps maintain cadence.',
  lFoot:  'Left foot offset describes where the foot lands relative to the hip. Landing closer to under the hip reduces braking forces.',
  rFoot:  'Right foot offset describes where the foot lands relative to the hip. Landing closer to under the hip reduces braking forces.',
  plantKnee: 'Stance knee angle at this phase. Reflects shock absorption and support during single-leg stance.',
  plantHip: 'Stance hip angle: the angle between the trunk and the stance thigh as the body passes over the foot. Close to 180\u00b0 means the thigh is nearly in line with the trunk.',
  leadKnee: 'Lead leg knee angle. Reflects how extended or flexed the forward leg is at this moment.',
  leadHip: 'Lead hip angle: the angle between the trunk and the forward thigh. A smaller angle means the thigh is further in front of the body (more hip flexion).',
  leadFoot: 'Lead leg foot offset relative to the hip. A larger positive value means the foot is landing further ahead.',
  trailHip: 'Trail hip angle: the angle between the trunk and the push-off thigh at toe-off. The thigh is normally behind the trunk here, so a smaller angle means more hip extension; 180\u00b0 means the thigh is in line with the trunk.',
  nearElbow: 'Elbow angle of the camera-side arm. Reflects arm carriage compactness.',
};

// -- Bell curve SVG builder --
function getRangeStats(phaseKey, metricKey) {
  // Prefer robust stats (median + MAD-based SD) when the reference doc has them.
  // Falls back to classical mean + SD for older docs that pre-date the robust fields.
  // leadFoot at foot strike: the baseline overstriding is graded on (eflGradedBaseline).
  var p = eflGradedBaseline(phaseKey, metricKey);
  if (p) return {mean: p.mean, sd: p.sd, source: p.source, n: p.n};
  var s = eflSexPhaseStats(phaseKey, metricKey);
  if (s) return {mean: s.mean, sd: s.sd, source: 'live', n: s.n};
  var d = DEFAULTS[metricKey] || {green:[0,0]};
  var mean = (d.green[0] + d.green[1]) / 2;
  var sd   = (d.green[1] - d.green[0]) / 3;
  return {mean: mean, sd: sd || 1, source: 'default', n: 0};
}

// Sex-combined stats (reads computed_ranges/combined). Used for metrics where there's
// no strong evidence of sex differences, so pooling gives a more stable baseline. Falls
// back to the currently selected sex's stats if the combined doc isn't present. scope
// says which baseline it is: 'combined', the selected sex, or 'default'.
function getCombinedStats(phaseKey, metricKey) {
  var cRanges = liveRanges.combined;
  var c = eflLiveStats(cRanges && cRanges[phaseKey] ? cRanges[phaseKey][metricKey] : null);
  if (c) return {mean: c.mean, sd: c.sd, source: 'live', n: c.n, scope: 'combined'};
  var st = getRangeStats(phaseKey, metricKey);
  st.scope = st.source === 'live' ? selectedSex : 'default';
  return st;
}

// The sessions a range entry rests on: its stored `sessions`, else (docs saved before that
// field) the fewest sessions its n values could come from at perSession values a session,
// so an old pooled entry is never read as resting on more sessions than it may have.
function eflEntrySessions(r, perSession) {
  if (typeof r.sessions === 'number' && isFinite(r.sessions)) return r.sessions;
  return Math.ceil(r.n / (perSession || 1));
}

// The live {mean, sd, n} of one range entry (robust centre/spread first, then classical
// mean/SD), or null when the entry is missing, unreliable, or rests on fewer than MIN_N
// values or MIN_N sessions. perSession: values per session (EFL_POOLED_PER_SESSION for a
// pooled entry), for docs that pre-date `sessions`.
function eflLiveStats(r, perSession) {
  if (!r || !r.reliable || !(r.n >= MIN_N) || !(eflEntrySessions(r, perSession) >= MIN_N)) return null;
  if (r.center != null && r.spread != null && r.spread > 0) return {mean: r.center, sd: r.spread, n: r.n};
  if (r.mean != null && r.sd != null && r.sd > 0) return {mean: r.mean, sd: r.sd, n: r.n};
  return null;
}
// The selected sex's live {mean, sd, n} for one phase and metric, or null.
function eflSexPhaseStats(phaseKey, metricKey) {
  var sexRanges = selectedSex ? liveRanges[selectedSex] : null;
  return eflLiveStats(sexRanges && sexRanges[phaseKey] ? sexRanges[phaseKey][metricKey] : null);
}

// Baseline for overstriding (leadFoot). In order: the selected sex's pooled entry; the
// sex-combined pooled entry (computed_ranges/combined), so a user who skips the sex step
// still gets the reference data; for leadFoot, the selected sex's per-phase l_foot/r_foot
// entries (older docs without a pooled section); else DEFAULTS. scope says which one:
// 'male' | 'female' | 'combined' | 'default'. source stays 'live' | 'default'.
function getPooledStats(metricKey) {
  var sexRanges = selectedSex ? liveRanges[selectedSex] : null;
  var s = eflLiveStats(sexRanges && sexRanges.pooled ? sexRanges.pooled[metricKey] : null, EFL_POOLED_PER_SESSION);
  if (s) return {mean: s.mean, sd: s.sd, source: 'live', scope: selectedSex, n: s.n};
  var c = eflLiveStats(liveRanges.combined && liveRanges.combined.pooled ? liveRanges.combined.pooled[metricKey] : null, EFL_POOLED_PER_SESSION);
  if (c) return {mean: c.mean, sd: c.sd, source: 'live', scope: 'combined', n: c.n};
  // Per-phase fallback for docs that pre-date the pooled section: the live phases only,
  // never a live phase averaged with a default.
  if (metricKey === 'leadFoot') {
    var live = ['l_foot', 'r_foot'].map(function(pk) { return eflSexPhaseStats(pk, 'leadFoot'); })
      .filter(function(st) { return st; });
    if (live.length) {
      var n = live.reduce(function(a, st) { return a + st.n; }, 0);
      var mean = live.reduce(function(a, st) { return a + st.mean; }, 0) / live.length;
      var sd = live.reduce(function(a, st) { return a + st.sd; }, 0) / live.length;
      return {mean: mean, sd: sd, source: 'live', scope: selectedSex, n: n};
    }
  }
  var d = DEFAULTS[metricKey] || {green:[0,0]};
  var dMean = (d.green[0] + d.green[1]) / 2;
  var dSd   = (d.green[1] - d.green[0]) / 3;
  return {mean: dMean, sd: dSd || 1, source: 'default', scope: 'default', n: 0};
}



// -- Sex selection --
function setSex(sex) {
  selectedSex = sex;
  document.getElementById('sex-card-male').className   = 'sex-card' + (sex==='male'?   ' active-male':'');
  document.getElementById('sex-card-female').className = 'sex-card' + (sex==='female'? ' active-female':'');
  updateRangesStatus();
  PHASE_DEFS.forEach(function(def) { if (phases[def.key] && phases[def.key].metrics) { updateSummaryCol(def.key); } });
}

function updateRangesStatus() {
  var el = document.getElementById('ranges-status');
  if (!el) return;
  if (!selectedSex) { el.className='sex-range-note'; el.textContent='Selecting a gender loads the relevant reference dataset for angle grading.'; return; }
  var r = liveRanges[selectedSex];
  if (r) {
    el.className='sex-range-note';
    el.innerHTML = '<span style="color:var(--good)">&#10003;</span> Live ' + selectedSex + ' ranges loaded';
  } else {
    el.className='sex-range-note';
    el.textContent = selectedSex.charAt(0).toUpperCase()+selectedSex.slice(1) + ' ranges selected -- using defaults until reference data is collected.';
  }
  var srcLabel = document.getElementById('range-source-label');
  if (srcLabel && selectedSex) srcLabel.textContent = selectedSex + ' elite';
}

// ==============================================================
//  GAIT ENGINE
// ==============================================================
const LEFT_KPS  = new Set([1,3,5,7,9,11,13,15]);
const RIGHT_KPS = new Set([2,4,6,8,10,12,14,16]);
const MIN_CONF  = 0.25;
const SKELETON  = [[5,7],[7,9],[6,8],[8,10],[5,6],[11,12],[5,11],[6,12],[11,13],[13,15],[12,14],[14,16],[0,5],[0,6]];

const PHASE_DEFS = [
  {key:'l_foot',    label:'L foot strike',      desc:'Left foot first fully contacts ground',         videoKey:'side',  side:'left',   detectsIssue:'Overstriding, torso position', guide:{title:'Left foot strike',  desc:'The instant the left foot first fully contacts the ground.',checks:['Left ankle at or near lowest point','Slight knee bend at contact','Foot lands close to under the hip','Trunk upright or slightly forward'],tip:'If the foot looks extended far in front, scrub slightly forward to the true contact moment.'}},
  {key:'r_foot',    label:'R foot strike',      desc:'Right foot first fully contacts ground',        videoKey:'side',  side:'right',  detectsIssue:'Overstriding, torso position', guide:{title:'Right foot strike', desc:'The instant the right foot first fully contacts the ground.',checks:['Right ankle at or near lowest point','Slight knee bend at contact','Hips level -- watch for excessive drop','Foot lands roughly under the hip'],tip:'Compare with left foot strike for asymmetries.'}},
  {key:'l_toe',     label:'L toe-off',          desc:'Left foot leaving the ground',             videoKey:'side',  side:'left',   detectsIssue:'Arm angle, torso position', guide:{title:'Left toe-off',      desc:'The moment the left foot pushes off. Hip extension is at maximum.',checks:['Left leg extended behind the body','Ankle plantarflexed (pushing through toes)','Left heel visibly raised','Opposite leg in mid-swing'],tip:'Toe-off is where propulsive power is generated.'}},
  {key:'r_toe',     label:'R toe-off',          desc:'Right foot leaving the ground',            videoKey:'side',  side:'right',  detectsIssue:'Arm angle, torso position', guide:{title:'Right toe-off',     desc:'The moment the right foot pushes off.',checks:['Right leg extended behind the body','Right ankle plantarflexed','Right heel raised','Opposite leg in mid-swing'],tip:'Compare with left toe-off for asymmetries.'}},
  {key:'mid',       label:'Mid-stance',         desc:'Body directly over support foot',          videoKey:'side',  side:'center', detectsIssue:'Torso position', guide:{title:'Mid-stance',        desc:'The body passes directly over the supporting foot.',checks:['Stance foot roughly under the hip','Swing leg in mid-flight','Trunk vertical or slightly forward','Arms in natural opposite-arm swing'],tip:'Key frame for trunk lean and hip drop.'}},
  {key:'mid_front_l', label:'L mid-stance (front)', desc:'Left foot planted under body, front view', videoKey:'front', side:'left',  detectsIssue:'Hip drop (L), arms crossing, knee valgus (L)', guide:{title:'Left foot mid-stance (front view)', desc:'A frontal view at the moment the left foot is planted directly underneath the body.',checks:['Left foot planted flat on the ground','Left foot directly underneath the body -- not ahead or behind','Right leg is in mid-swing','Hips clearly visible for drop measurement'],tip:"Look for the instant the runner's body passes directly over the left stance foot."}},
  {key:'mid_front_r', label:'R mid-stance (front)', desc:'Right foot planted under body, front view', videoKey:'front', side:'right', detectsIssue:'Hip drop (R), arms crossing, knee valgus (R)', guide:{title:'Right foot mid-stance (front view)', desc:'A frontal view at the moment the right foot is planted directly underneath the body.',checks:['Right foot planted flat on the ground','Right foot directly underneath the body -- not ahead or behind','Left leg is in mid-swing','Hips clearly visible for drop measurement'],tip:"Look for the instant the runner's body passes directly over the right stance foot."}},
  {key:'mid_back_l',  label:'L mid-stance (back)',  desc:'Left foot planted under body, rear view',  videoKey:'back',  side:'left',  detectsIssue:'Hip drop (L), confirms the front view', detectsIssueNoFront:'Hip drop (L), knee valgus (L)', guideDescNoFront:'A rear view at the moment the left foot is planted directly underneath the body. Measures left-stance hip drop and knee valgus.', guide:{title:'Left foot mid-stance (back view)', desc:'A rear view at the moment the left foot is planted directly underneath the body. Confirms left-stance hip drop from the front view.',checks:['Left foot planted flat on the ground','Left foot directly underneath the body','Right leg in mid-swing','PSIS / lower back clearly visible'],tip:"Pick the instant the body passes directly over the left stance foot, viewed from behind."}},
  {key:'mid_back_r',  label:'R mid-stance (back)',  desc:'Right foot planted under body, rear view', videoKey:'back',  side:'right', detectsIssue:'Hip drop (R), confirms the front view', detectsIssueNoFront:'Hip drop (R), knee valgus (R)', guideDescNoFront:'A rear view at the moment the right foot is planted directly underneath the body. Measures right-stance hip drop and knee valgus.', guide:{title:'Right foot mid-stance (back view)', desc:'A rear view at the moment the right foot is planted directly underneath the body. Confirms right-stance hip drop from the front view.',checks:['Right foot planted flat on the ground','Right foot directly underneath the body','Left leg in mid-swing','PSIS / lower back clearly visible'],tip:"Pick the instant the body passes directly over the right stance foot, viewed from behind."}},
];

const PHASE_GROUPS = [
  {label:'Stride & propulsion', keys:['l_foot','r_foot','l_toe','r_toe']},
  {label:'Posture & trunk', keys:['mid']},
  {label:'Hip & lateral mechanics', keys:['mid_front_l','mid_front_r','mid_back_l','mid_back_r']},
];

// -- Optional front clip --
// The front clip is optional: on a treadmill the console blocks it. eflNoFront is true
// when the session has no front clip. A scan sets it from the upload (never from decode
// success, so a front clip that fails to decode still counts as present and arms crossing
// reads "Not measured"); a saved session sets it from its noFront field. With no front
// clip the two front phases are never built and arms crossing is not checked at all.
// Every phase list, count and number shown to the user comes from the helpers below, so
// the back phases read 6 and 7 when there is no front clip.
var eflNoFront = false;
function eflActivePhaseDefs() {
  return eflNoFront ? PHASE_DEFS.filter(function(d){ return d.videoKey !== 'front'; }) : PHASE_DEFS;
}
// The phase's number as shown to the user: 1-based and consecutive over the active phases.
function eflPhaseNum(key) {
  return eflActivePhaseDefs().findIndex(function(d){ return d.key === key; }) + 1;
}
// PHASE_GROUPS without the phases this session doesn't have (a group left empty is dropped).
function eflActivePhaseGroups() {
  if (!eflNoFront) return PHASE_GROUPS;
  var keys = eflActivePhaseDefs().map(function(d){ return d.key; });
  return PHASE_GROUPS.map(function(g){
    return {label: g.label, keys: g.keys.filter(function(k){ return keys.indexOf(k) !== -1; })};
  }).filter(function(g){ return g.keys.length > 0; });
}
// The card and guide copy for a phase in this session: with no front view, the back
// phases say what they measure instead of "confirms the front view".
function eflPhaseCopy(def) {
  if (!eflNoFront || !def.detectsIssueNoFront) return {detectsIssue: def.detectsIssue, guide: def.guide};
  return {detectsIssue: def.detectsIssueNoFront, guide: Object.assign({}, def.guide, {desc: def.guideDescNoFront || def.guide.desc})};
}

const SUMMARY_COL_ORDER = ['l_foot','r_foot','l_toe','r_toe','mid'];
const GROUP_STARTS       = new Set(['l_foot','l_toe','mid']);

const METRIC_ROWS = [
  {key:'trunk', label:'Trunk lean',  dot:'var(--gold)',  fmt:function(v){return (v>0?'+':'')+v.toFixed(1)+'\u00b0';}, hint:'Elite: 5-20 fwd'},
  {key:'lKnee', label:'L knee',     dot:'var(--left)',  fmt:function(v){return v.toFixed(0)+'\u00b0';},               hint:'Phase-dependent'},
  {key:'rKnee', label:'R knee',     dot:'var(--right)', fmt:function(v){return v.toFixed(0)+'\u00b0';},               hint:'Phase-dependent'},
  {key:'lHip',  label:'L hip',      dot:'var(--left)',  fmt:function(v){return v.toFixed(0)+'\u00b0';},               hint:'Stance: 160-180'},
  {key:'rHip',  label:'R hip',      dot:'var(--right)', fmt:function(v){return v.toFixed(0)+'\u00b0';},               hint:'Stance: 160-180'},
  {key:'lElbow',label:'L elbow',    dot:'var(--left)',  fmt:function(v){return v.toFixed(0)+'\u00b0';},               hint:'Elite: 80-110'},
  {key:'rElbow',label:'R elbow',    dot:'var(--right)', fmt:function(v){return v.toFixed(0)+'\u00b0';},               hint:'Elite: 80-110'},
  {key:'lFoot', label:'L foot off.',dot:'var(--left)',  fmt:function(v){return (v>0?'+':'')+v.toFixed(2);},           hint:'+ = under body'},
  {key:'rFoot', label:'R foot off.',dot:'var(--right)', fmt:function(v){return (v>0?'+':'')+v.toFixed(2);},           hint:'+ = under body'},
  {key:'plantKnee', label:'Stance knee', dot:'var(--cyan)', fmt:function(v){return v.toFixed(0)+'\u00b0';}, hint:'Stance phase'},
  {key:'plantHip', label:'Stance hip', dot:'var(--cyan)', fmt:function(v){return v.toFixed(0)+'\u00b0';}, hint:'Stance phase'},
  {key:'leadKnee', label:'Lead knee', dot:'var(--cyan)', fmt:function(v){return v.toFixed(0)+'\u00b0';}, hint:'Lead leg'},
  {key:'leadHip', label:'Lead hip', dot:'var(--cyan)', fmt:function(v){return v.toFixed(0)+'\u00b0';}, hint:'Lead leg'},
  {key:'leadFoot', label:'Lead foot off.', dot:'var(--cyan)', fmt:function(v){return (v>0?'+':'')+v.toFixed(2);}, hint:'Lead leg'},
  {key:'trailHip', label:'Trail hip', dot:'var(--cyan)', fmt:function(v){return v.toFixed(0)+'\u00b0';}, hint:'Trailing leg'},
  {key:'nearElbow', label:'Elbow', dot:'var(--cyan)', fmt:function(v){return v.toFixed(0)+'\u00b0';}, hint:'Camera-side arm'},
];

const PHASE_METRICS = {
  l_foot:    ['trunk','leadKnee','leadHip','leadFoot','nearElbow'],
  r_foot:    ['trunk','leadKnee','leadHip','leadFoot','nearElbow'],
  l_toe:     ['trunk','leadHip','trailHip','nearElbow'],
  r_toe:     ['trunk','leadHip','trailHip','nearElbow'],
  mid:         ['trunk','plantKnee','plantHip','nearElbow'],
  mid_front_l: [],
  mid_front_r: [],
  mid_back_l:  [],
  mid_back_r:  [],
};
function isRelevant(phaseKey, metricKey){ var pm=PHASE_METRICS[phaseKey]; return !pm || pm.length===0 || pm.includes(metricKey); }
