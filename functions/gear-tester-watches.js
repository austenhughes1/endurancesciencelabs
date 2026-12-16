// ════════════════════════════════════════════════════════════════
// functions/gear-tester-watches.js
//
// The watches a gear tester can have: every Garmin model the TBR Garmin
// app builds for, so one we can make a sideload copy for. One list for
// both sides: the signup page (/admin/testers/) loads this file with a
// script tag to fill its watch menu, and gear-testers.js requires it to
// decide who qualifies. No dependencies; runs in a browser and in Node.
//
// build is the Connect IQ product id, as in the app's manifest.xml
// (tbr-garmin-iq, TheBalancedRunner/tbrGarminIQ/manifest.xml) and in the
// sideload file names. One build can cover several models: a tactix 7 is
// a fenix7x. Names and which models share a build come from the Connect
// IQ device files (compiler.json displayName).
//
// When the app's manifest changes, change this list to match;
//   TBR_MANIFEST=<path to manifest.xml> node functions/gear-testers.test.js
// compares the two.
// ════════════════════════════════════════════════════════════════
(function (root, factory) {
  var api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.GearTesterWatches = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // The choice for everyone else. It never qualifies.
  var OTHER = "other";

  // [family, [[model, [[build, size or edition], ...]], ...]]
  // A model with one build has no size to ask for ("").
  var FAMILIES = [
    ["Forerunner", [
      ["Forerunner 255", [["fr255", "Forerunner 255 (46 mm)"], ["fr255m", "Forerunner 255 Music (46 mm)"], ["fr255s", "Forerunner 255S (41 mm)"], ["fr255sm", "Forerunner 255S Music (41 mm)"]]],
      ["Forerunner 265", [["fr265", "Forerunner 265 (46 mm)"], ["fr265s", "Forerunner 265S (42 mm)"]]],
      ["Forerunner 570", [["fr57042mm", "42 mm"], ["fr57047mm", "47 mm"]]],
      ["Forerunner 955 / 955 Solar", [["fr955", ""]]],
      ["Forerunner 965", [["fr965", ""]]],
      ["Forerunner 970", [["fr970", ""]]],
    ]],
    ["fēnix", [
      ["fēnix 7 / 7 Solar", [["fenix7s", "fēnix 7S (42 mm)"], ["fenix7", "fēnix 7 (47 mm)"], ["fenix7x", "fēnix 7X (51 mm)"]]],
      ["fēnix 7 Pro", [["fenix7spro", "fēnix 7S Pro (42 mm)"], ["fenix7pro", "fēnix 7 Pro (47 mm)"], ["fenix7xpro", "fēnix 7X Pro (51 mm)"], ["fenix7pronowifi", "fēnix 7 Pro, no Wi-Fi"], ["fenix7xpronowifi", "fēnix 7X Pro, no Wi-Fi"]]],
      ["fēnix 8 AMOLED", [["fenix843mm", "43 mm"], ["fenix847mm", "47 mm"], ["fenix847mm", "51 mm"]]],
      ["fēnix 8 Solar", [["fenix8solar47mm", "47 mm"], ["fenix8solar51mm", "51 mm"]]],
      ["fēnix 8 Pro", [["fenix8pro47mm", "47 mm"], ["fenix8pro47mm", "51 mm"], ["fenix8pro47mm", "51 mm MicroLED"]]],
      ["fēnix 9", [["fenix943mm", "43 mm"], ["fenix947mm", "47 mm"], ["fenix947mm", "51 mm"]]],
      ["fēnix 9 Pro", [["fenix9pro43mm", "43 mm"], ["fenix9pro47mm", "47 mm"], ["fenix9pro51mm", "51 mm"]]],
      ["fēnix 9 Pro Solar", [["fenix9prosolar47mm", "47 mm"], ["fenix9prosolar51mm", "51 mm"]]],
      ["fēnix E", [["fenixe", ""]]],
    ]],
    ["epix", [
      ["epix (Gen 2)", [["epix2", ""]]],
      ["epix Pro (Gen 2)", [["epix2pro42mm", "42 mm"], ["epix2pro47mm", "47 mm"], ["epix2pro51mm", "51 mm"]]],
    ]],
    ["Enduro", [
      ["Enduro 2", [["fenix7x", ""]]],
      ["Enduro 3", [["enduro3", ""]]],
    ]],
    ["Instinct", [
      ["Instinct 3 AMOLED", [["instinct3amoled45mm", "45 mm"], ["instinct3amoled50mm", "50 mm"]]],
      ["Instinct Crossover AMOLED", [["instinctcrossoveramoled", ""]]],
    ]],
    ["Venu", [
      ["Venu 4", [["venu441mm", "41 mm"], ["venu445mm", "45 mm"]]],
      ["Venu X1", [["venux1", ""]]],
    ]],
    ["tactix", [
      ["tactix 7", [["fenix7x", ""]]],
      ["tactix 7 AMOLED", [["epix2pro51mm", ""]]],
      ["tactix 8 AMOLED", [["fenix847mm", "47 mm"], ["fenix847mm", "51 mm"]]],
      ["tactix 8 Solar", [["fenix8solar51mm", ""]]],
    ]],
    ["quatix", [
      ["quatix 7", [["fenix7", ""]]],
      ["quatix 7X Solar", [["fenix7x", ""]]],
      ["quatix 7 Sapphire", [["epix2", ""]]],
      ["quatix 7 Pro", [["epix2pro47mm", ""]]],
      ["quatix 8", [["fenix847mm", "47 mm"], ["fenix847mm", "51 mm"]]],
      ["quatix 8 Pro", [["fenix8pro47mm", "47 mm"], ["fenix8pro47mm", "51 mm"]]],
    ]],
    ["MARQ", [
      ["MARQ (Gen 2)", [["marq2", ""]]],
      ["MARQ Aviator (Gen 2)", [["marq2aviator", ""]]],
    ]],
    ["Descent", [
      ["Descent G2", [["descentg2", ""]]],
      ["Descent Mk3 / Mk3i", [["descentmk343mm", "43 mm"], ["descentmk351mm", "51 mm"]]],
    ]],
    ["D2", [
      ["D2 Air X15", [["venu445mm", ""]]],
      ["D2 Mach 1", [["d2mach1", ""]]],
      ["D2 Mach 1 Pro", [["epix2pro51mm", ""]]],
      ["D2 Mach 2", [["d2mach2", ""]]],
      ["D2 Mach 2 Pro", [["d2mach2pro", ""]]],
    ]],
  ];

  function slug(s) {
    return s.toLowerCase().replace(/ē/g, "e").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  }

  // "fēnix 8 Solar" + "47 mm" -> "fēnix 8 Solar, 47 mm". Sizes with their own
  // model name (a Forerunner 265S) are written out in full in the list.
  function fullName(family, model, size) {
    if (!size) return model;
    return size.indexOf(family + " ") === 0 ? size : model + ", " + size;
  }

  // [{ family, models: [{ id, name, options: [{ id, size, build, name }] }] }]
  var families = FAMILIES.map(function (f) {
    return {
      family: f[0],
      models: f[1].map(function (m) {
        var id = slug(m[0]);
        return {
          id: id,
          name: m[0],
          options: m[1].map(function (o) {
            return { id: o[1] ? id + "--" + slug(o[1]) : id, size: o[1], build: o[0], name: fullName(f[0], m[0], o[1]) };
          }),
        };
      }),
    };
  });

  var byId = {};
  families.forEach(function (f) {
    f.models.forEach(function (m) { m.options.forEach(function (o) { byId[o.id] = o; }); });
  });

  // The option for an id -> { id, name, build, qualifies }, or null when the
  // id is no choice on the list.
  function find(id) {
    if (id === OTHER) return { id: OTHER, name: "Other", build: null, qualifies: false };
    if (typeof id !== "string" || !Object.prototype.hasOwnProperty.call(byId, id)) return null;
    var o = byId[id];
    return { id: o.id, name: o.name, build: o.build, qualifies: true };
  }

  return { OTHER: OTHER, families: families, find: find };
});
