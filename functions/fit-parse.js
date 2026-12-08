// Parses a FIT file in memory, for the Garmin and COROS imports.
"use strict";

let fitParserP = null;
function loadFitParser() {
  if (!fitParserP) {
    fitParserP = import("fit-file-parser").then((m) => {
      let P = m.default || m;
      if (P && P.default) P = P.default;
      return P;
    });
  }
  return fitParserP;
}

// { records, laps, sessions, ... }, or {} when the file can't be read.
exports.parseFit = async function parseFit(buf) {
  const FitParser = await loadFitParser();
  return new Promise((resolve) => {
    const fp = new FitParser({ force: true, mode: "list", speedUnit: "m/s", lengthUnit: "m" });
    fp.parse(buf, (err, data) => resolve(err || !data ? {} : data));
  });
};
