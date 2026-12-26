// ════════════════════════════════════════════════════════════════
//  esFormLab report data for the server PDFs (form report and
//  comparison report).
//
//  The page keeps its own copies of these tables and rules in
//  esformlab/gait-data.js (DEFAULTS, METRIC_BIO, PHASE_DEFS,
//  METRIC_ROWS, PHASE_METRICS, MIN_N, the range helpers),
//  esformlab/gait-engine.js (REPORT_DATA), esformlab/report-render.js
//  (which checks were measured, the side tag) and
//  esformlab/saved-analyses.js (the saved-doc clean-up, the Compare
//  verdicts). The copies here must say the same thing:
//  functions/esformlab-report-data.test.js loads the page's files in a
//  node vm and checks that they do, so change both together.
//
//  No dependencies, so that test runs with plain node and no
//  npm install. report-renderer.js and comparison-renderer.js draw
//  the PDFs from what this module returns.
// ════════════════════════════════════════════════════════════════
"use strict";

// A range is reliable from MIN_N reference SESSIONS (not values). A pooled entry
// (computed_ranges .pooled: L and R together) holds up to POOLED_PER_SESSION values per session.
const MIN_N = 5;
const POOLED_PER_SESSION = 2;

// Hip angles (lHip, rHip, plantHip, leadHip, trailHip) are the unsigned trunk-thigh angle, so
// they never exceed 180: their bands stop there. Foot offsets: centred on 0.05 with SD 0.15, so
// with no reliable reference data a lead foot above +0.20 torso heights is "Above range".
const DEFAULTS = {
  trunk: { green: [5, 20], warn: [-10, 30] },
  lKnee: { green: [120, 175], warn: [90, 185] },
  rKnee: { green: [120, 175], warn: [90, 185] },
  lHip: { green: [140, 180], warn: [110, 180] },
  rHip: { green: [140, 180], warn: [110, 180] },
  lElbow: { green: [50, 110], warn: [20, 130] },
  rElbow: { green: [50, 110], warn: [20, 130] },
  lFoot: { green: [-0.175, 0.275], warn: [-0.4, 0.5] },
  rFoot: { green: [-0.175, 0.275], warn: [-0.4, 0.5] },
  plantKnee: { green: [120, 175], warn: [90, 185] },
  plantHip: { green: [140, 180], warn: [110, 180] },
  leadKnee: { green: [120, 175], warn: [90, 185] },
  leadHip: { green: [140, 180], warn: [110, 180] },
  leadFoot: { green: [-0.175, 0.275], warn: [-0.4, 0.5] },
  trailHip: { green: [140, 180], warn: [110, 180] },
  nearElbow: { green: [50, 110], warn: [20, 130] },
};

const PHASE_DEFS = [
  { key: "l_foot", label: "L foot strike", desc: "Left foot first fully contacts ground", videoKey: "side" },
  { key: "r_foot", label: "R foot strike", desc: "Right foot first fully contacts ground", videoKey: "side" },
  { key: "l_toe", label: "L toe-off", desc: "Left foot leaving the ground", videoKey: "side" },
  { key: "r_toe", label: "R toe-off", desc: "Right foot leaving the ground", videoKey: "side" },
  { key: "mid", label: "Mid-stance", desc: "Body directly over support foot", videoKey: "side" },
  { key: "mid_front_l", label: "L mid-stance (front)", desc: "Left foot planted under body, front view", videoKey: "front" },
  { key: "mid_front_r", label: "R mid-stance (front)", desc: "Right foot planted under body, front view", videoKey: "front" },
  { key: "mid_back_l", label: "L mid-stance (back)", desc: "Left foot planted under body, rear view", videoKey: "back" },
  { key: "mid_back_r", label: "R mid-stance (back)", desc: "Right foot planted under body, rear view", videoKey: "back" },
];

const SUMMARY_COL_ORDER = ["l_foot", "r_foot", "l_toe", "r_toe", "mid"];

// Formatters return strings, matching the in-browser METRIC_ROWS.fmt closures.
const METRIC_ROWS = [
  { key: "trunk", label: "Trunk lean", fmt: (v) => (v > 0 ? "+" : "") + v.toFixed(1) + "°" },
  { key: "lKnee", label: "L knee", fmt: (v) => v.toFixed(0) + "°" },
  { key: "rKnee", label: "R knee", fmt: (v) => v.toFixed(0) + "°" },
  { key: "lHip", label: "L hip", fmt: (v) => v.toFixed(0) + "°" },
  { key: "rHip", label: "R hip", fmt: (v) => v.toFixed(0) + "°" },
  { key: "lElbow", label: "L elbow", fmt: (v) => v.toFixed(0) + "°" },
  { key: "rElbow", label: "R elbow", fmt: (v) => v.toFixed(0) + "°" },
  { key: "lFoot", label: "L foot off.", fmt: (v) => (v > 0 ? "+" : "") + v.toFixed(2) },
  { key: "rFoot", label: "R foot off.", fmt: (v) => (v > 0 ? "+" : "") + v.toFixed(2) },
  { key: "plantKnee", label: "Stance knee", fmt: (v) => v.toFixed(0) + "°" },
  { key: "plantHip", label: "Stance hip", fmt: (v) => v.toFixed(0) + "°" },
  { key: "leadKnee", label: "Lead knee", fmt: (v) => v.toFixed(0) + "°" },
  { key: "leadHip", label: "Lead hip", fmt: (v) => v.toFixed(0) + "°" },
  { key: "leadFoot", label: "Lead foot off.", fmt: (v) => (v > 0 ? "+" : "") + v.toFixed(2) },
  { key: "trailHip", label: "Trail hip", fmt: (v) => v.toFixed(0) + "°" },
  { key: "nearElbow", label: "Elbow", fmt: (v) => v.toFixed(0) + "°" },
];

const PHASE_METRICS = {
  l_foot: ["trunk", "leadKnee", "leadHip", "leadFoot", "nearElbow"],
  r_foot: ["trunk", "leadKnee", "leadHip", "leadFoot", "nearElbow"],
  l_toe: ["trunk", "leadHip", "trailHip", "nearElbow"],
  r_toe: ["trunk", "leadHip", "trailHip", "nearElbow"],
  mid: ["trunk", "plantKnee", "plantHip", "nearElbow"],
  mid_front_l: [],
  mid_front_r: [],
  mid_back_l: [],
  mid_back_r: [],
};

function isRelevant(phaseKey, metricKey) {
  const pm = PHASE_METRICS[phaseKey];
  return !pm || pm.length === 0 || pm.includes(metricKey);
}

const METRIC_BIO = {
  trunk: "Trunk lean affects load transfer to the glutes and braking force at foot strike. A moderate forward lean is typical of efficient running.",
  lKnee: "Left knee angle reflects shock absorption at contact and drive during push-off. It varies significantly by gait phase.",
  rKnee: "Right knee angle reflects shock absorption at contact and drive during push-off. It varies significantly by gait phase.",
  lHip: "Left hip angle: the angle between the trunk and the left thigh. 180° means the thigh is in line with the trunk; a smaller angle means the thigh is further in front of or behind that line.",
  rHip: "Right hip angle: the angle between the trunk and the right thigh. 180° means the thigh is in line with the trunk; a smaller angle means the thigh is further in front of or behind that line.",
  lElbow: "Left elbow angle reflects arm carriage. A compact arm swing reduces rotational energy cost and helps maintain cadence.",
  rElbow: "Right elbow angle reflects arm carriage. A compact arm swing reduces rotational energy cost and helps maintain cadence.",
  lFoot: "Left foot offset describes where the foot lands relative to the hip. Landing closer to under the hip reduces braking forces.",
  rFoot: "Right foot offset describes where the foot lands relative to the hip. Landing closer to under the hip reduces braking forces.",
  plantKnee: "Stance knee angle at this phase. Reflects shock absorption and support during single-leg stance.",
  plantHip: "Stance hip angle: the angle between the trunk and the stance thigh as the body passes over the foot. Close to 180° means the thigh is nearly in line with the trunk.",
  leadKnee: "Lead leg knee angle. Reflects how extended or flexed the forward leg is at this moment.",
  leadHip: "Lead hip angle: the angle between the trunk and the forward thigh. A smaller angle means the thigh is further in front of the body (more hip flexion).",
  leadFoot: "Lead leg foot offset relative to the hip. A larger positive value means the foot is landing further ahead.",
  trailHip: "Trail hip angle: the angle between the trunk and the push-off thigh at toe-off. The thigh is normally behind the trunk here, so a smaller angle means more hip extension; 180° means the thigh is in line with the trunk.",
  nearElbow: "Elbow angle of the camera-side arm. Reflects arm carriage compactness.",
};

// Report copy per check (the page: REPORT_DATA in esformlab/gait-engine.js).
const REPORT_DATA = {
  overstriding: {
    title: "Overstriding",
    clear: "No significant overstriding detected",
    summary: {
      notable: "Your foot is landing well ahead of your hip at contact, which acts like a brake with every stride.",
      mild: "Your foot is landing slightly ahead of your hip at contact. This is common but can increase braking forces over time.",
    },
    whatThisMeans:
      "Your foot is landing too far in front of your body at initial contact, often with a reaching pattern and a less vertical shin upon landing. This can result in a strong heel-first contact farther in front of the body than is ideal.",
    whyItMatters:
      "Landing with the foot far ahead of the hip is linked to greater braking forces, higher knee demands, and a less energy-efficient stride. These higher loading patterns have been associated with several running injury profiles, though the relationship is not perfectly consistent across all studies.",
    whyItMattersRef: "https://pubmed.ncbi.nlm.nih.gov/26538175/",
    possibleReasons: [
      { text: "Low cadence relative to speed -- not enough flight time between steps, often because the trailing leg is not generating enough vertical force at push-off to let the lead leg naturally land more underneath the body before contact.", ref: "https://pmc.ncbi.nlm.nih.gov/articles/PMC6883353/" },
      { text: "Reaching forward from the hip or knee in terminal swing instead of letting the body travel over the foot, potentially due to not enough push-off from the trailing leg.", ref: "https://pmc.ncbi.nlm.nih.gov/articles/PMC4714754/" },
      { text: "Running too upright, which increases the leg angle at contact.", ref: "https://pmc.ncbi.nlm.nih.gov/articles/PMC4714754/" },
      { text: "Fatigue, downhill running, or pushing pace faster than is well controlled.", ref: "https://pmc.ncbi.nlm.nih.gov/articles/PMC10818105/" },
      { text: "Measurement note: the selected foot-strike frame may be slightly before or after actual contact, or the side camera may not be perfectly perpendicular.", ref: "" },
    ],
    formCues: [
      { text: 'Increase cadence by not "reaching" with the lead leg. This is the most well-supported first cue for overstriding -- it usually shortens step length and reduces lower-body loading.', ref: "https://pmc.ncbi.nlm.nih.gov/articles/PMC10761631/" },
      { text: "Take shorter, quicker steps. Decreasing step length has been shown to reduce musculoskeletal loads and tibial strain.", ref: "https://pubmed.ncbi.nlm.nih.gov/37488528/" },
      { text: "Land closer underneath your body with a more vertical shin. A relatively vertical shin at landing is tied to lower braking forces. This can be achieved by producing more vertical force with the trailing leg push-off, giving yourself more time in the air to get the leg back underneath you.", ref: "https://pubmed.ncbi.nlm.nih.gov/26538175/" },
      { text: "Run softer and quieter. Soft-landing cues can reduce impact-related forces and work well when paired with cadence feedback.", ref: "https://pmc.ncbi.nlm.nih.gov/articles/PMC10939780/" },
    ],
    confidence: "This can be flagged with relatively high confidence when it repeats across multiple left and right foot strikes from the side view.",
  },
  hipDrop: {
    title: "Hip drop",
    clear: "No significant hip drop detected",
    summary: {
      notable: "Your pelvis tilts significantly away from level during stance, which increases stress on the knee and IT band.",
      mild: "Your pelvis tilts slightly away from level during stance -- a sign that your glute medius could be working harder.",
    },
    whatThisMeans:
      "During stance, your pelvis tilts away from horizontal instead of staying level. The value is the size of that tilt at each leg’s mid-stance frame, not which hip is lower, so the swing-side hip dropping and the stance-side hip dropping give the same number. Healthy recreational runners typically sit in the 3–8° range; values above ~10° are consistent with higher injury risk per Bramah et al. 2018. 2D video carries roughly ±3–5° of measurement uncertainty vs 3D motion capture, so a single value near a threshold is a prompt for further assessment, not a diagnosis. A left–right asymmetry of 3° or more is itself clinically meaningful, even when both sides are within the healthy range.",
    whyItMatters:
      "Greater pelvic drop and related hip mechanics are commonly observed in runners with patellofemoral pain, ITBS, MTSS, and other lower-chain overload patterns (Bramah 2018: each 1° increase raises the odds of injured classification by ~80%). Not every runner with pelvic drop will have symptoms, but persistent elevation with marked asymmetry warrants a closer look.",
    whyItMattersRef: "https://pmc.ncbi.nlm.nih.gov/articles/PMC3984468/",
    possibleReasons: [
      { text: "Hip abductor or glute medius strength may not be sufficient to hold the pelvis level under the demands of single-leg stance.", ref: "https://pmc.ncbi.nlm.nih.gov/articles/PMC9528670/" },
      { text: "Decreased knee drive and vertical force at push-off, resulting in longer ground contact times -- the longer the foot is on the ground, the more time the pelvis has to hold position under load.", ref: "https://pmc.ncbi.nlm.nih.gov/articles/PMC9629574/" },
      { text: "Fatigue or pain-related compensation.", ref: "https://pubmed.ncbi.nlm.nih.gov/30503256/" },
      { text: "Coordination issue rather than pure weakness -- strength alone does not fully explain pelvic control in all runners.", ref: "https://pmc.ncbi.nlm.nih.gov/articles/PMC8628027/" },
      { text: "Measurement note: camera not perfectly centered, pelvis obscured by clothing, or phase selected outside true mid-stance.", ref: "" },
    ],
    formCues: [
      { text: "Improve knee drive and vertical force at push-off. A compact, relaxed arm carriage -- shoulders dropped, shoulder blades not squeezed together -- supports this by reducing rotational drag through the trunk. The combined effect can lower ground contact time and reduce the time the pelvis needs to stabilize.", ref: "https://pmc.ncbi.nlm.nih.gov/articles/PMC9629574/" },
      { text: "Strengthen the glute medius with side planks, banded clamshells, monster walks, and similar exercises.", ref: "https://pmc.ncbi.nlm.nih.gov/articles/PMC3201064/" },
      { text: "Run tall through the stance hip. This is a simplified cue for reducing collapse over the support leg -- best paired with visual feedback.", ref: "https://pmc.ncbi.nlm.nih.gov/articles/PMC3501612/" },
      { text: "Consider a slight cadence increase. A modest increase often reduces hip and knee loading and can help runners who collapse into stance. Most useful if you are also overstriding or have a low cadence (under 165 spm for most runners, possibly under 160 for taller runners).", ref: "https://pmc.ncbi.nlm.nih.gov/articles/PMC3022995/" },
    ],
    confidence: "This often responds to hip and pelvic control work, but should be confirmed across several mid-stance frames before drawing strong conclusions.",
  },
  torsoUpright: {
    title: "Torso position (too upright)",
    clear: "No significant trunk position issues detected",
    summary: {
      notable: "You are running very upright or even leaning slightly backward, which works against forward momentum.",
      mild: "You are running quite upright, which can reduce the natural forward momentum from a slight lean.",
    },
    whatThisMeans:
      "Your trunk shows very little forward lean, especially at contact and during stance. You may be running very upright or even leaning slightly backward.",
    whyItMatters:
      "A more upright or backward trunk posture increases the leg angle at contact and can increase knee loading. A modest forward lean can reduce patellofemoral loading and improve economy -- but too much or too little lean can work against you.",
    whyItMattersRef: "https://pubmed.ncbi.nlm.nih.gov/33257431/",
    possibleReasons: [
      { text: "Overstriding and low cadence often pair with an upright posture.", ref: "https://pmc.ncbi.nlm.nih.gov/articles/PMC4714754/" },
      { text: "Natural posture preference or habitual standing posture carrying into running.", ref: "" },
      { text: "Overcorrecting against slouching, or a fear of falling forward.", ref: "" },
      { text: "Pain avoidance strategy.", ref: "" },
      { text: "Measurement note: wrong phase frame, side camera not level, or treadmill handrail or background affecting the vertical reference.", ref: "" },
    ],
    formCues: [
      { text: "Lean slightly from the ankles, not the waist.", ref: "https://pubmed.ncbi.nlm.nih.gov/34537800/" },
      { text: '"Fall" into the next step. This is a practical cue for creating a small whole-body lean without bending at the hips.', ref: "" },
      { text: "Quicker feet under you. Increasing cadence can reduce the need to reach in front and may indirectly improve trunk posture.", ref: "https://pmc.ncbi.nlm.nih.gov/articles/PMC3022995/" },
      { text: "Keep your ribcage stacked over your pelvis, then tip the whole unit slightly forward. Reduce the space between the front of your ribs and your pelvis in a natural way -- do not actively crunch or tuck. This helps distinguish a beneficial lean from bending at the waist.", ref: "https://pubmed.ncbi.nlm.nih.gov/34537800/" },
    ],
    confidence: "A mild increase in whole-body forward lean may reduce braking and knee load, but excessive lean is not the goal.",
  },
  torsoLean: {
    title: "Torso position (excessive lean)",
    clear: "No significant trunk position issues detected",
    summary: {
      notable: "Your trunk is leaning significantly forward during stance, which can overload the lower back and hamstrings.",
      mild: "Your forward lean is slightly more than typical for efficient running.",
    },
    whatThisMeans: "Your trunk shows more forward lean than is typical during stance.",
    whyItMatters: "Excessive forward lean can shift load to the lower back and hamstrings and reduce running economy.",
    whyItMattersRef: "https://pubmed.ncbi.nlm.nih.gov/33257431/",
    possibleReasons: [
      { text: "Bending at the waist rather than leaning from the ankles.", ref: "" },
      { text: "Fatigue causing loss of core stability.", ref: "" },
      { text: "Measurement note: wrong phase frame or camera not level.", ref: "" },
    ],
    formCues: [
      { text: "Make sure the lean comes from the ankles rather than the waist. A slight forward lean is good -- but too much shifts load to the lower back.", ref: "https://pubmed.ncbi.nlm.nih.gov/34537800/" },
      { text: "Engage your core to maintain a neutral spine -- keep your ribcage stacked over your pelvis.", ref: "" },
    ],
    confidence: "A mild increase in whole-body forward lean may reduce braking and knee load, but excessive lean is not the goal.",
  },
  armAngle: {
    title: "Arm angle too open",
    clear: "No significant arm angle issues detected",
    summary: {
      notable: "Your hands are dropping well below the ideal range during the swing phase, which makes the arm swing larger and less efficient, and may increase energy cost.",
      mild: "Your hands are dropping lower than ideal, which makes the arm swing larger and less efficient, and may increase energy cost.",
    },
    whatThisMeans:
      "Your elbows are more extended than expected during running, with hands dropping low and traveling in a wider arc than may be beneficial.",
    whyItMatters:
      "A very open elbow angle tends to produce a longer, lower arm lever -- which can drag the trunk forward, increase rotational drag through the torso, and reduce running economy. An ideal elbow angle is not precisely defined in the literature, but this is flagged when the elbow angles are well outside the typical range.",
    whyItMattersRef: "https://pubmed.ncbi.nlm.nih.gov/31289110/",
    possibleReasons: [
      { text: "Natural style -- this may not be a problem on its own for every runner.", ref: "" },
      { text: "Fatigue leading to a longer arm lever or less compact carriage.", ref: "" },
      { text: "Pace mismatch: faster running tends to produce a more compact arm swing.", ref: "" },
      { text: "Measurement note: elbow partially occluded, or the phase captured at the end of swing.", ref: "" },
    ],
    formCues: [
      { text: "Keep your hands relaxed and let the swing originate at the shoulder, not the hands. Think of driving forward from the elbow, rather than pumping the hands up and down. Palms should face the torso (not the ground, not pointed away).", ref: "https://pubmed.ncbi.nlm.nih.gov/31289110/" },
      { text: "Use the arms to support a strong, vertical push-off rather than to drag yourself forward with a wide, low swing. A more compact arm path keeps the trunk quiet so the legs can do the work of lengthening stride and adding flight time.", ref: "https://pmc.ncbi.nlm.nih.gov/articles/PMC4887549/" },
    ],
    confidence: "Arm swing is very individual. The goal is an efficient, natural-feeling, compact arm carriage that supports a strong push-off rather than dragging you forward with a wide, low swing.",
  },
  kneeValgus: {
    title: "Knee valgus",
    clear: "No significant knee valgus detected",
    summary: {
      notable: "Your knee is collapsing noticeably inward during stance, which increases stress on the ACL and patellofemoral joint.",
      mild: "There is slight inward movement of the knee during stance. This is very common and often responds well to targeted exercises.",
    },
    whatThisMeans:
      'Your knee collapses inward from the hip–ankle line during stance (measured as 2D Frontal Plane Projection Angle (FPPA) at the mid-stance frame, with the foot under the body). Healthy recreational runners typically sit in the 2–6° range; values above ~10° are uncommon in uninjured cohorts. 2D video carries roughly ±3–5° of measurement uncertainty vs 3D motion capture, and FPPA is a composite that captures hip adduction and pelvic drop alongside true knee motion -- so an elevated FPPA usually indicates upstream hip control issues, not isolated knee dysfunction. A left–right asymmetry of 3° or more is itself clinically meaningful even when both sides look "OK".',
    whyItMatters:
      'Visible medial knee collapse is associated with patellofemoral pain (PFP), iliotibial band syndrome (ITBS), and medial tibial stress syndrome in runners (Powers 2010; Bramah 2018). Most of that association runs through hip adduction and pelvic drop -- "knee valgus" in running is largely a downstream expression of hip/glute control. A runner with elevated FPPA should also look at their hip drop result, since strengthening hips/core is usually higher-yield than knee-focused work.',
    whyItMattersRef: "https://pmc.ncbi.nlm.nih.gov/articles/PMC9818693/",
    possibleReasons: [
      { text: "Hip strength and control may not be sufficient to keep the knee tracking straight.", ref: "https://pmc.ncbi.nlm.nih.gov/articles/PMC9818693/" },
      { text: "Pelvic drop upstream can contribute to knee collapse.", ref: "https://pmc.ncbi.nlm.nih.gov/articles/PMC3501612/" },
      { text: "Narrow step width -- widening it can reduce hip adduction and knee loading.", ref: "https://pubmed.ncbi.nlm.nih.gov/40095991/" },
      { text: "Fatigue.", ref: "" },
      { text: "Measurement note: front or back camera misalignment, foot angle making a neutral knee appear valgus in 2D, or analyzing a stride with pelvic rotation.", ref: "" },
    ],
    formCues: [
      { text: "Strengthen the glute medius with side planks, banded clamshells, monster walks, and similar exercises.", ref: "https://pmc.ncbi.nlm.nih.gov/articles/PMC3201064/" },
      { text: "Slightly increase step width. Try running on a surface with a visible line -- ideally, the feet should land to either side of the line, rather than both landing on top of it or crossing to the opposite side.", ref: "https://pubmed.ncbi.nlm.nih.gov/40095991/" },
      { text: "Slightly increase cadence. Increasing step rate reduces hip and knee loading and tends to reduce peak hip adduction.", ref: "https://pmc.ncbi.nlm.nih.gov/articles/PMC3022995/" },
    ],
    confidence: "2D running valgus can be noisy from stride to stride. Confirm with multiple frame analyses. You can further confirm by doing loaded or single-leg squats and checking if the knee tracks inward during the squat.",
  },
  armsCrossing: {
    title: "Arms crossing midline",
    clear: "No significant arm crossing detected",
    summary: {
      notable: "Your arms are clearly crossing your body centerline, which creates rotational force your core has to counteract with every step.",
      mild: "Your arms are occasionally crossing your body centerline, which creates slight rotational forces.",
    },
    whatThisMeans:
      "Your hands swing across the body past the midline (halfway between your shoulders) instead of staying on their own side. When only one arm crosses, that asymmetry can reflect compensatory trunk rotation -- often pointing back to a lower-body issue (asymmetric hip drop, foot strike, or stride length) rather than an arm-swing problem in isolation.",
    whyItMatters:
      "Arm swing helps control whole-body angular momentum. Active arm swing can reduce torso rotation and metabolic cost. Excessive arm crossing is commonly described as a potential economy issue, though there is not strong evidence proving a specific amount of midline crossing is harmful in otherwise healthy runners. Asymmetric crossing (one arm only) is a stronger signal than symmetric crossing -- look at your hip drop and overstriding results too if one arm is flagged.",
    whyItMattersRef: "https://pubmed.ncbi.nlm.nih.gov/25031455/",
    possibleReasons: [
      { text: "Elbows too far from the body, causing the direction of arm swing to be at an angle rather than straight forward and back.", ref: "" },
      { text: "Compensation for trunk rotation, narrow step width, or asymmetry elsewhere.", ref: "" },
      { text: "Measurement note: front or back camera not centered, shoulder landmarks obscured, or the stride captured during a turn or head movement.", ref: "" },
    ],
    formCues: [
      { text: 'Swing "chin to hip" -- not across your zipper. The arm swing should focus on the path of the elbow, not the hands. An effective arm swing reduces torso rotation.', ref: "https://pmc.ncbi.nlm.nih.gov/articles/PMC11929735/" },
      { text: "Let the arms swing naturally -- do not force a big drive or suppress arm motion. The evidence favors preserving a natural arm swing rather than over-manipulating it.", ref: "https://pmc.ncbi.nlm.nih.gov/articles/PMC4887549/" },
      { text: "Relax the shoulders and hands. This is more of a coaching heuristic than a directly studied intervention, but it helps.", ref: "" },
    ],
    confidence: "Arm crossing is typically not a large issue unless it is a strong, excessive crossing of the midline that causes extra torso rotation.",
  },
};

// ────────────────────────────────────────────────────────────────
//  Range helpers, parameterized over liveRanges + selectedSex (no
//  globals). liveRanges = { male, female, combined }, each the
//  `.phases` map of a computed_ranges/{sex} doc, exactly as the page
//  loads them: per-phase entries under the phase key, the pooled
//  leadFoot under `pooled`, the arm-drive elbow under `arm_drive`.
// ────────────────────────────────────────────────────────────────

function makeHelpers(liveRanges, selectedSex) {
  const ranges = liveRanges && typeof liveRanges === "object" ? liveRanges : {};
  const sex = selectedSex === "male" || selectedSex === "female" ? selectedSex : null;

  // The sessions a range entry rests on: its stored `sessions`, else (docs saved before that
  // field) the fewest sessions its n values could come from at perSession values a session.
  function entrySessions(r, perSession) {
    if (typeof r.sessions === "number" && isFinite(r.sessions)) return r.sessions;
    return Math.ceil(r.n / (perSession || 1));
  }
  // The live {mean, sd, n} of one range entry (robust centre/spread first, then classical
  // mean/SD), or null when the entry is missing, unreliable, or rests on fewer than MIN_N
  // values or MIN_N sessions.
  function liveStats(r, perSession) {
    if (!r || !r.reliable || !(r.n >= MIN_N) || !(entrySessions(r, perSession) >= MIN_N)) return null;
    if (r.center != null && r.spread != null && r.spread > 0) return { mean: r.center, sd: r.spread, n: r.n };
    if (r.mean != null && r.sd != null && r.sd > 0) return { mean: r.mean, sd: r.sd, n: r.n };
    return null;
  }
  function sexPhaseStats(phaseKey, metricKey) {
    const sexRanges = sex ? ranges[sex] : null;
    return liveStats(sexRanges && sexRanges[phaseKey] ? sexRanges[phaseKey][metricKey] : null);
  }

  // Overstriding's baseline, in the page's order: this sex's pooled entry, the sex-combined
  // pooled entry, this sex's per-phase l_foot/r_foot entries (docs without a pooled section),
  // else DEFAULTS.
  function getPooledStats(metricKey) {
    const sexRanges = sex ? ranges[sex] : null;
    const s = liveStats(sexRanges && sexRanges.pooled ? sexRanges.pooled[metricKey] : null, POOLED_PER_SESSION);
    if (s) return { mean: s.mean, sd: s.sd, source: "live", scope: sex, n: s.n };
    const comb = ranges.combined;
    const c = liveStats(comb && comb.pooled ? comb.pooled[metricKey] : null, POOLED_PER_SESSION);
    if (c) return { mean: c.mean, sd: c.sd, source: "live", scope: "combined", n: c.n };
    if (metricKey === "leadFoot") {
      const live = ["l_foot", "r_foot"].map((pk) => sexPhaseStats(pk, "leadFoot")).filter((st) => st);
      if (live.length) {
        const n = live.reduce((a, st) => a + st.n, 0);
        const mean = live.reduce((a, st) => a + st.mean, 0) / live.length;
        const sd = live.reduce((a, st) => a + st.sd, 0) / live.length;
        return { mean, sd, source: "live", scope: sex, n };
      }
    }
    const d = DEFAULTS[metricKey] || { green: [0, 0] };
    const dMean = (d.green[0] + d.green[1]) / 2;
    const dSd = (d.green[1] - d.green[0]) / 3;
    return { mean: dMean, sd: dSd || 1, source: "default", scope: "default", n: 0 };
  }

  // leadFoot at foot strike is drawn against the baseline overstriding is graded on
  // (green = mean +/- SD, warn = mean +/- 2 SD), so "Above range" there means a mild or
  // notable grade, as on the page.
  function gradedBaseline(phaseKey, metricKey) {
    if (metricKey !== "leadFoot" || (phaseKey !== "l_foot" && phaseKey !== "r_foot")) return null;
    return getPooledStats("leadFoot");
  }

  function getRange(phaseKey, metricKey) {
    const p = gradedBaseline(phaseKey, metricKey);
    if (p) return { green: [p.mean - p.sd, p.mean + p.sd], warn: [p.mean - 2 * p.sd, p.mean + 2 * p.sd], source: p.source, n: p.n };
    const sexRanges = sex ? ranges[sex] : null;
    if (sexRanges) {
      const r = sexRanges[phaseKey] ? sexRanges[phaseKey][metricKey] : null;
      if (r && r.reliable && r.n >= MIN_N && r.green && r.warn) {
        return { green: r.green, warn: r.warn, source: "live", n: r.n };
      }
    }
    const d = DEFAULTS[metricKey] || { green: [0, 0], warn: [0, 0] };
    return { green: d.green, warn: d.warn, source: "default", n: 0 };
  }

  function positionLabel(val, metricKey, phaseKey) {
    if (val === undefined || val === null || !isFinite(val)) return "";
    const rng = getRange(phaseKey || "mid", metricKey || "trunk");
    const green = rng.green;
    if (val >= green[0] && val <= green[1]) return "Within range";
    if (val < green[0]) return "Below range";
    return "Above range";
  }

  function getRangeStats(phaseKey, metricKey) {
    const p = gradedBaseline(phaseKey, metricKey);
    if (p) return { mean: p.mean, sd: p.sd, source: p.source, n: p.n };
    const s = sexPhaseStats(phaseKey, metricKey);
    if (s) return { mean: s.mean, sd: s.sd, source: "live", n: s.n };
    const d = DEFAULTS[metricKey] || { green: [0, 0] };
    const mean = (d.green[0] + d.green[1]) / 2;
    const sd = (d.green[1] - d.green[0]) / 3;
    return { mean, sd: sd || 1, source: "default", n: 0 };
  }

  // Sex-combined stats (computed_ranges/combined) first, as the page's getCombinedStats (arm
  // angle): else the selected sex's, else defaults. scope: 'combined', the sex or 'default'.
  function getCombinedStats(phaseKey, metricKey) {
    const comb = ranges.combined;
    const c = liveStats(comb && comb[phaseKey] ? comb[phaseKey][metricKey] : null);
    if (c) return { mean: c.mean, sd: c.sd, source: "live", n: c.n, scope: "combined" };
    const st = getRangeStats(phaseKey, metricKey);
    st.scope = st.source === "live" ? sex : "default";
    return st;
  }

  return { getRange, getRangeStats, positionLabel, getPooledStats, getCombinedStats };
}

// The side a metric was read on, as the page writes it: "L" or "R". Anything
// else in a payload or saved doc prints no label (cleanSavedPhase keeps the same two).
function sideTag(v) { return v === "L" || v === "R" ? " (" + v + ")" : ""; }
function metricSideLabel(key, m) {
  if (!m) return "";
  if (key === "nearElbow") return sideTag(m.nearElbowSide);
  if (key === "leadKnee" || key === "leadHip" || key === "leadFoot") return sideTag(m.leadSide);
  if (key === "trailHip") return sideTag(m.trailSide);
  if (key === "plantKnee" || key === "plantHip") return sideTag(m.plantSide);
  return "";
}

// ────────────────────────────────────────────────────────────────
//  A PDF request's own text and data (index.js parseReportInput).
// ────────────────────────────────────────────────────────────────

// The cover title fields (sessionName, and athleteName, which the page sends
// with the same value): trimmed and cut to 120 characters.
const TITLE_MAX = 120;
function cleanTitle(v) { return typeof v === "string" ? v.trim().slice(0, TITLE_MAX).trim() : ""; }

// A plain copy of request data (phases, lastIssues): own keys only, never
// "__proto__", "constructor" or "prototype". The access-code fingerprint reads
// own phase keys (access-codes.js canonicalAnalysis); with this copy the PDF
// never draws a phase hidden in a prototype either.
const UNSAFE_KEYS = ["__proto__", "constructor", "prototype"];
function plainCopy(v) {
  if (Array.isArray(v)) return v.map(plainCopy);
  if (!v || typeof v !== "object") return v;
  const out = {};
  Object.keys(v).forEach((k) => { if (UNSAFE_KEYS.indexOf(k) < 0) out[k] = plainCopy(v[k]); });
  return out;
}

// ────────────────────────────────────────────────────────────────
//  Which checks were measured. Same rule as the page
//  (esformlab/report-render.js eflIssueMeasured / eflIssueSideMeasured
//  / eflSideTagText): a result that says measured: true|false is
//  believed; a detected result was measured; an older result without
//  the flag is measured when the saved phases hold an input for it,
//  read the way detectIssues reads them (no side metrics from a phase
//  with sideView === false or noPose). With no phases at all there is
//  nothing to infer from and the stored result stands.
// ────────────────────────────────────────────────────────────────

const SIDE_KEYS = ["l_foot", "r_foot", "l_toe", "r_toe", "mid"];

function num(v) { return typeof v === "number" && isFinite(v); }

function phaseIn(phases, pk) {
  if (!phases || typeof phases !== "object" || !Object.prototype.hasOwnProperty.call(phases, pk)) return null;
  const ph = phases[pk];
  return ph && typeof ph === "object" ? ph : null;
}

// A side phase's metrics, or null when it gave none the checks may use.
function sideMetricsIn(phases, pk) {
  const ph = phaseIn(phases, pk);
  if (!ph || ph.noPose || ph.sideView === false) return null;
  return ph.metrics && typeof ph.metrics === "object" ? ph.metrics : null;
}

// A front/back phase's readings (saved sessions keep them as frontBackMetrics,
// live ones send them as metrics too).
function frontBackIn(phases, pk) {
  const ph = phaseIn(phases, pk);
  if (!ph || ph.noPose) return null;
  const m = ph.frontBackMetrics || ph.metrics;
  return m && typeof m === "object" ? m : null;
}

function fbHas(phases, pk, field) {
  const f = frontBackIn(phases, pk);
  return !!f && num(f[field]);
}

function footHas(phases, pk, field) {
  const m = sideMetricsIn(phases, pk);
  if (!m) return false;
  if (m.leadFoot !== undefined) return num(m.leadFoot);
  return num(m[field]);
}

// Per side (L/R), which sides of a check had an input; null for checks graded as a whole.
function inferSideMeasured(key, issue, phases) {
  if (key === "overstriding") return { L: footHas(phases, "l_foot", "lFoot"), R: footHas(phases, "r_foot", "rFoot") };
  if (key === "hipDrop") {
    return {
      L: fbHas(phases, "mid_front_l", "hipDropDeg") || fbHas(phases, "mid_back_l", "hipDropDeg"),
      R: fbHas(phases, "mid_front_r", "hipDropDeg") || fbHas(phases, "mid_back_r", "hipDropDeg"),
    };
  }
  if (key === "armsCrossing") {
    return {
      L: fbHas(phases, "mid_front_l", "lWristCross") || fbHas(phases, "mid_front_r", "lWristCross"),
      R: fbHas(phases, "mid_front_l", "rWristCross") || fbHas(phases, "mid_front_r", "rWristCross"),
    };
  }
  if (key === "kneeValgus") {
    // Results that say which view graded each leg: measured where a view is named.
    if (issue && issue.views && typeof issue.views === "object") return { L: !!issue.views.L, R: !!issue.views.R };
    // Older results were graded from the front frames only.
    return { L: fbHas(phases, "mid_front_l", "lKneeValgusDeg"), R: fbHas(phases, "mid_front_r", "rKneeValgusDeg") };
  }
  return null;
}

function inferMeasured(key, issue, phases) {
  const sm = inferSideMeasured(key, issue, phases);
  if (sm) return sm.L || sm.R;
  if (key === "torsoPosition") {
    return SIDE_KEYS.some((pk) => { const m = sideMetricsIn(phases, pk); return !!m && num(m.trunk); });
  }
  if (key === "armAngle") {
    return ["l_toe", "r_toe"].some((pk) => {
      const m = sideMetricsIn(phases, pk);
      return !!m && (num(m.nearElbow) || num(m.lElbow) || num(m.rElbow));
    });
  }
  return true;
}

function issueMeasured(key, issue, phases) {
  if (!issue || typeof issue !== "object") return false;
  if (typeof issue.measured === "boolean") return issue.measured;
  if (issue.detected === true) return true;
  if (!phases || typeof phases !== "object") return true;
  return inferMeasured(key, issue, phases);
}

function issueSideMeasured(key, issue, phases) {
  const sm = issue && issue.sideMeasured;
  if (sm && typeof sm === "object" && typeof sm.L === "boolean" && typeof sm.R === "boolean") return { L: sm.L, R: sm.R };
  if (!phases || typeof phases !== "object") return { L: true, R: true };
  return inferSideMeasured(key, issue, phases) || { L: true, R: true };
}

// "Left side only" / "Right arm only" / "Both sides". "only" is said only when the other
// side was measured; otherwise "Left arm · right not measured".
function sideTagText(issue, sideMeasured) {
  if (!issue || issue.detected !== true || !issue.sideSev || typeof issue.sideSev !== "object") return "";
  const arm = issue.sideTagLabel === "arm";
  const noun = arm ? "arm" : "side";
  const sev = (v) => v === "mild" || v === "notable";
  const sL = sev(issue.sideSev.L), sR = sev(issue.sideSev.R);
  const m = sideMeasured || { L: true, R: true };
  if (sL && sR) return "Both " + (arm ? "arms" : "sides");
  if (sL) return m.R ? "Left " + noun + " only" : "Left " + noun + " · right not measured";
  if (sR) return m.L ? "Right " + noun + " only" : "Right " + noun + " · left not measured";
  return "";
}

// ────────────────────────────────────────────────────────────────
//  Issue clean-up (same whitelist as the page's eflCleanIssue).
//  Saved docs and report payloads are written by the user, so only
//  known values pass: detected/measured booleans, severities
//  'mild'|'notable', the arm/side noun, the torso cue, the views.
// ────────────────────────────────────────────────────────────────

const ISSUE_KEYS = ["overstriding", "hipDrop", "armsCrossing", "torsoPosition", "armAngle", "kneeValgus"];

function cleanSev(v) { return v === "mild" || v === "notable" ? v : null; }
function cleanView(v) { return v === "front" || v === "back" ? v : null; }

function cleanIssue(key, raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const sev = cleanSev(raw.severity);
  const out = { detected: raw.detected === true && sev !== null, severity: null, details: typeof raw.details === "string" ? raw.details.slice(0, 500) : "" };
  if (out.detected) out.severity = sev;
  if (typeof raw.measured === "boolean") out.measured = raw.measured;
  if (out.measured === false) { out.detected = false; out.severity = null; }
  if (raw.sideSev && typeof raw.sideSev === "object") out.sideSev = { L: cleanSev(raw.sideSev.L), R: cleanSev(raw.sideSev.R) };
  const sm = raw.sideMeasured;
  if (sm && typeof sm === "object" && typeof sm.L === "boolean" && typeof sm.R === "boolean") out.sideMeasured = { L: sm.L, R: sm.R };
  if (raw.sideTagLabel === "side" || raw.sideTagLabel === "arm") out.sideTagLabel = raw.sideTagLabel;
  if (key === "torsoPosition" && (raw.cueKey === "torsoUpright" || raw.cueKey === "torsoLean")) out.cueKey = raw.cueKey;
  if (raw.views && typeof raw.views === "object") out.views = { L: cleanView(raw.views.L), R: cleanView(raw.views.R) };
  return out;
}

function cleanIssues(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  ISSUE_KEYS.forEach((k) => {
    const iss = Object.prototype.hasOwnProperty.call(raw, k) ? cleanIssue(k, raw[k]) : null;
    if (iss) out[k] = iss;
  });
  return out;
}

// A saved doc's phases map, cleaned the way the page cleans it (eflCleanSavedPhases): side
// phases keep finite METRIC_ROWS values, 'L'|'R' side labels and a boolean sideView;
// front/back phases keep their frontBackMetrics as finite numbers or null. null when the
// doc has no phases map.
const FB_NUM_KEYS = ["hipDrop", "hipDropAbs", "hipDropDeg", "lWristCross", "rWristCross",
  "lKneeValgus", "rKneeValgus", "lKneeValgusDeg", "rKneeValgusDeg", "avgConfidence"];
const SIDE_LABEL_KEYS = ["nearElbowSide", "leadSide", "trailSide", "plantSide"];
function isObj(v) { return !!v && typeof v === "object" && !Array.isArray(v); }
function cleanNum(v) { return num(v) ? v : null; }
function cleanSavedPhase(def, raw) {
  if (!isObj(raw)) return null;
  const t = cleanNum(raw.t);
  const out = { t: t !== null ? t : 0, detected: raw.detected === true,
    quality: raw.quality === "strong" || raw.quality === "fair" || raw.quality === "weak" ? raw.quality : null };
  if (def.videoKey === "side") {
    if (typeof raw.sideView === "boolean") out.sideView = raw.sideView;
    if (isObj(raw.metrics)) {
      const m = {};
      METRIC_ROWS.forEach((r) => { const v = cleanNum(raw.metrics[r.key]); if (v !== null) m[r.key] = v; });
      SIDE_LABEL_KEYS.forEach((k) => { if (raw.metrics[k] === "L" || raw.metrics[k] === "R") m[k] = raw.metrics[k]; });
      out.metrics = m;
    }
  } else if (isObj(raw.frontBackMetrics)) {
    const f = {};
    FB_NUM_KEYS.forEach((k) => { f[k] = cleanNum(raw.frontBackMetrics[k]); });
    const fb = raw.frontBackMetrics;
    f.stanceSide = fb.stanceSide === "left" || fb.stanceSide === "right" ? fb.stanceSide : null;
    f.hipDropRef = fb.hipDropRef === "tilt-corrected" || fb.hipDropRef === "trunk" ? fb.hipDropRef : null;
    out.frontBackMetrics = f;
  }
  return out;
}
function cleanSavedPhases(raw) {
  if (!isObj(raw)) return null;
  const out = {};
  PHASE_DEFS.forEach((def) => {
    const p = Object.prototype.hasOwnProperty.call(raw, def.key) ? cleanSavedPhase(def, raw[def.key]) : null;
    if (p) out[def.key] = p;
  });
  return out;
}

// ────────────────────────────────────────────────────────────────
//  "What we found": one row per check, in the page's order.
// ────────────────────────────────────────────────────────────────

const CHECK_INPUTS = {
  overstriding: "the L and R foot-strike frames",
  torsoPosition: "the side-view frames",
  armAngle: "the L and R toe-off frames",
  hipDrop: "the front and back mid-stance frames",
  armsCrossing: "the front mid-stance frames",
  kneeValgus: "the front and back mid-stance frames",
};
// With no front clip, hip drop and knee valgus read the back frames only.
function checkInputs(key, noFront) {
  if (noFront && (key === "hipDrop" || key === "kneeValgus")) return "the back mid-stance frames";
  return CHECK_INPUTS[key] || "its frames";
}

const REPORT_ISSUES = [
  { key: "overstriding", dataKey: "overstriding" },
  { key: "hipDrop", dataKey: "hipDrop" },
  { key: "armsCrossing", dataKey: "armsCrossing" },
  { key: "torsoPosition", dataKey: null },
  { key: "armAngle", dataKey: "armAngle" },
  { key: "kneeValgus", dataKey: "kneeValgus" },
];

// rows: { key, dataKey, rd, issue, state: 'notable'|'mild'|'clear'|'unmeasured', summaryText, sideTag }.
// headline: 'all-clear' (nothing found and every check ran), 'incomplete' (nothing found, some
// checks could not run) or null (something was found). total = checks in this report (5 with no
// front clip, else 6), as on the page.
function reportSummary(lastIssues, phases, noFront) {
  const issues = cleanIssues(lastIssues);
  const list = REPORT_ISSUES.filter((item) => !(noFront && item.key === "armsCrossing"));
  const rows = [];
  list.forEach((item) => {
    const issue = issues[item.key];
    if (!issue) return;
    const dk = item.dataKey || issue.cueKey || "torsoUpright";
    const rd = REPORT_DATA[dk];
    if (!rd) return;
    const measured = issueMeasured(item.key, issue, phases);
    let state, summaryText;
    if (issue.detected) { state = issue.severity; summaryText = rd.summary[issue.severity]; }
    else if (measured) { state = "clear"; summaryText = rd.clear; }
    else { state = "unmeasured"; summaryText = "This check couldn't run: " + checkInputs(item.key, noFront) + " had no usable measurement."; }
    const sideTag = sideTagText(issue, issueSideMeasured(item.key, issue, phases));
    rows.push({ key: item.key, dataKey: dk, rd, issue, state, summaryText, sideTag });
  });
  const detected = rows.filter((r) => r.state === "mild" || r.state === "notable").length;
  const unmeasured = rows.filter((r) => r.state === "unmeasured").length;
  return { rows, detected, unmeasured, total: list.length, headline: detected ? null : unmeasured ? "incomplete" : "all-clear" };
}

// The form report's reference-set lines (server only): `cover` under the title and `curves`,
// the lead of the bell-curve pages' note. Built from the baselines the range helpers return,
// so each says what was used: the selected sex's elite data (rangeMeta[sex] = sessions in
// computed_ranges/{sex}, null when unknown) or the general default ranges, and names every
// measured range-based check graded on another baseline (overstriding: getPooledStats; arm
// angle: getCombinedStats, the sex-combined data first). Hip drop, knee valgus and arms
// crossing use fixed cut-offs, not reference ranges.
function referenceText(liveRanges, selectedSex, rangeMeta, lastIssues, phases) {
  const sex = selectedSex === "male" || selectedSex === "female" ? selectedSex : null;
  const H = makeHelpers(liveRanges, sex);
  const issues = cleanIssues(lastIssues);
  const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1);
  const refN = sex && isObj(rangeMeta) && typeof rangeMeta[sex] === "number" ? rangeMeta[sex] : null;
  // The per-phase ranges (every bell curve but the foot-strike lead foot, and torso position).
  const ownLive = !!sex && (refN === null || refN >= MIN_N);
  const why = sex ? "too few " + sex + " reference sessions so far" : "no sex selected";
  const scopeText = (st) => st.source !== "live" ? "general default range"
    : st.scope === "combined" ? "elite runners, both sexes" : cap(st.scope) + " elite runners";
  const differs = (st) => ownLive ? !(st.source === "live" && st.scope === sex) : st.source === "live";
  const shown = (key) => !!issues[key] && issueMeasured(key, issues[key], phases);
  const pool = H.getPooledStats("leadFoot");
  const others = [];
  if (shown("overstriding") && differs(pool)) others.push("overstriding (" + scopeText(pool) + ")");
  const arm = H.getCombinedStats("arm_drive", "nearElbow");
  if (shown("armAngle") && differs(arm)) others.push("arm angle (" + scopeText(arm) + ")");

  let cover;
  if (!ownLive) cover = "Reference set: general default ranges (" + why + ").";
  else cover = "Reference set: " + cap(sex) + " elite runners " + (refN === null ? "where enough samples exist" : "(" + refN + " sessions)") +
    ". Metrics with too few samples fall back to general default ranges.";
  if (others.length) cover += " Checks graded on another baseline: " + others.join(" and ") + ".";

  let curves = ownLive
    ? "The bell curves and ranges in the following pages are based on data from elite-level marathoners where enough reference sessions exist."
    : (sex ? "There are too few " + sex + " reference sessions so far" : "No sex was selected for this analysis") +
      ", so the ranges on the following pages are general default bands, not elite reference data.";
  if (shown("overstriding") && differs(pool)) {
    curves += (ownLive ? " The lead-foot curves at foot strike use " : " The exception is the lead-foot curves at foot strike: they use ") +
      (pool.source === "live" ? (pool.scope === "combined" ? "elite runners of both sexes" : cap(pool.scope) + " elite runners") : "the general default band") +
      ", the baseline overstriding is graded on.";
  }
  curves += " Each curve is marked Elite avg (elite reference data) or Default center (a general default band).";
  return { cover, curves };
}

// ────────────────────────────────────────────────────────────────
//  Compare: the verdict per check for two saved sessions (same rule
//  as the page's eflCompareIssueRows). A check missing from a session,
//  or not measured in it, reads "Not measured", and then there is no
//  Improved/Worsened.
// ────────────────────────────────────────────────────────────────

const COMPARE_ISSUES = [
  { key: "overstriding", title: "Overstriding" },
  { key: "hipDrop", title: "Hip drop" },
  { key: "armsCrossing", title: "Arms crossing midline" },
  { key: "torsoPosition", title: "Torso position" },
  { key: "armAngle", title: "Arm angle" },
  { key: "kneeValgus", title: "Knee valgus" },
];

function cmpSevRank(issue) {
  if (!issue || !issue.detected) return 0;
  if (issue.severity === "mild") return 1;
  if (issue.severity === "notable") return 2;
  return 0;
}

// cell: { state: 'notable'|'mild'|'clear'|'unmeasured', cue: 'torsoLean'|'torsoUpright'|null }.
// dir: 'improved'|'same'|'worsened'|'changed' (torso flagged both times, other way) | null.
function compareRows(dA, dB) {
  const a0 = dA && typeof dA === "object" ? dA : {};
  const b0 = dB && typeof dB === "object" ? dB : {};
  // Arms crossing needs a front clip: when either session had none, the row is left out.
  const noFront = a0.noFront === true || b0.noFront === true;
  const issuesA = cleanIssues(a0.issues), issuesB = cleanIssues(b0.issues);
  const phasesA = cleanSavedPhases(a0.phases), phasesB = cleanSavedPhases(b0.phases);
  const cell = (key, iss, phs) => {
    if (!iss || !issueMeasured(key, iss, phs)) return { state: "unmeasured", cue: null };
    return { state: iss.detected ? iss.severity : "clear", cue: iss.detected && iss.cueKey ? iss.cueKey : null };
  };
  return COMPARE_ISSUES.filter((ik) => !(noFront && ik.key === "armsCrossing")).map((ik) => {
    const a = issuesA[ik.key] || null, b = issuesB[ik.key] || null;
    const ca = cell(ik.key, a, phasesA), cb = cell(ik.key, b, phasesB);
    let dir = null;
    if (ca.state !== "unmeasured" && cb.state !== "unmeasured") {
      if (ik.key === "torsoPosition" && a.detected && b.detected && (a.cueKey || null) !== (b.cueKey || null)) dir = "changed";
      else {
        const rA = cmpSevRank(a), rB = cmpSevRank(b);
        dir = rB < rA ? "improved" : rB === rA ? "same" : "worsened";
      }
    }
    return { key: ik.key, title: ik.title, a: ca, b: cb, dir };
  });
}

// A saved session's side metrics for one phase, or null when that phase gave none
// (no metrics, or a frame marked "Needs side view": sideView === false).
function savedSideMetrics(doc, pk) {
  const def = PHASE_DEFS.find((d) => d.key === pk);
  const raw = doc && isObj(doc.phases) && Object.prototype.hasOwnProperty.call(doc.phases, pk) ? doc.phases[pk] : null;
  const ph = def ? cleanSavedPhase(def, raw) : null;
  if (!ph || ph.sideView === false) return null;
  return ph.metrics || null;
}

module.exports = {
  MIN_N,
  DEFAULTS,
  PHASE_DEFS,
  SUMMARY_COL_ORDER,
  METRIC_ROWS,
  PHASE_METRICS,
  isRelevant,
  METRIC_BIO,
  REPORT_DATA,
  makeHelpers,
  metricSideLabel,
  TITLE_MAX,
  cleanTitle,
  plainCopy,
  sideMetricsIn,
  frontBackIn,
  inferMeasured,
  inferSideMeasured,
  issueMeasured,
  issueSideMeasured,
  sideTagText,
  cleanIssue,
  cleanIssues,
  cleanSavedPhases,
  checkInputs,
  reportSummary,
  referenceText,
  compareRows,
  savedSideMetrics,
};
