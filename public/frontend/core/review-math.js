// Shared arithmetic, LaTeX \frac AST compiler, inline [? A | B] resolver & unit-conversion verifier.

// Resolve inline OCR low-confidence tags: "[? 1/2 | 1/12]" -> "1/2", "[? 14,4]" -> "14,4"
export const INLINE_UNCERTAIN_RX = /\[\?\s*([^|\]]+?)(?:\s*\|\s*([^\]]+?))?\s*\]/gu;

export function resolveInlineUncertain(input) {
  return String(input || "").replace(INLINE_UNCERTAIN_RX, (_, primary) => String(primary || "").trim());
}

export function parseInlineUncertainTokens(input) {
  const s = String(input || "");
  const out = [];
  let m;
  const rx = new RegExp(INLINE_UNCERTAIN_RX.source, "gu");
  while ((m = rx.exec(s)) !== null) {
    const primary = String(m[1] || "").trim();
    const alt = m[2] !== undefined ? String(m[2] || "").trim() : "";
    if (primary) {
      out.push({
        raw: m[0],
        primary,
        alt,
        index: m.index,
      });
    }
  }
  return out;
}

/**
 * Detects ambiguous flat 1D expressions that mix horizontal division (':' or '÷')
 * with a flat slash fraction ('/') without LaTeX \frac{...}{...} grouping
 * (e.g., "6 : 8/60 = 45" or "6/2 : 15 = 45"), excluding common compound units (km/h, m/s...).
 */
export function hasAmbiguousFlatFraction(input) {
  let s = resolveInlineUncertain(input);
  if (!s) return false;
  s = s
    .replace(/\[ĐÃ GẠCH BỎ:[^\]]*\]/gi, " ")
    .replace(/~~[^~]*~~/g, " ");
  // Strip already-valid LaTeX \frac{...}{...} blocks (handles nested compound fractions)
  for (let pass = 0; pass < 8 && /\\frac\s*\{[^{}]*\}\s*\{[^{}]*\}/.test(s); pass++) {
    s = s.replace(/\\frac\s*\{[^{}]*\}\s*\{[^{}]*\}/g, " 1 ");
  }
  // Strip common compound units so they never trigger false positives
  s = s.replace(/\b(?:km\/h|m\/s|cm\/s|mm\/s|m\/phút|km\/phút|g\/cm3|g\/cm³|kg\/m3|kg\/m³|g\/ml|kg\/l|l\/h|ml\/s|vòng\/phút|đ\/kg)\b/gi, " ");
  const atom = "(?:\\d+(?:[.,]\\d+)?|[A-Za-z])";
  const divBeforeFrac = new RegExp(`${atom}\\s*[:÷]\\s*${atom}\\s*\\/\\s*${atom}`);
  const fracBeforeDiv = new RegExp(`${atom}\\s*\\/\\s*${atom}\\s*[:÷]\\s*${atom}`);
  return divBeforeFrac.test(s) || fracBeforeDiv.test(s);
}

function readBraceGroup(src, pos) {
  let i = pos;
  while (i < src.length && /\s/.test(src[i])) i++;
  if (i >= src.length) return ["", i];
  if (src[i] === "{") {
    let depth = 0;
    const start = i + 1;
    while (i < src.length) {
      if (src[i] === "{") depth++;
      else if (src[i] === "}") {
        depth--;
        if (depth === 0) return [src.slice(start, i), i + 1];
      }
      i++;
    }
    return [src.slice(start), src.length];
  }
  if (src[i] === "\\") {
    const cmd = src.slice(i).match(/^\\[A-Za-z]+/);
    if (cmd) return [cmd[0], i + cmd[0].length];
  }
  return [src[i], i + 1];
}

/**
 * Deterministically compiles LaTeX math constructs (\frac{A}{B}, \sqrt{X}, \cdot, \times, \div, \text{...}, $...$)
 * into parenthesized 1D arithmetic while preserving exact 2D fraction bar grouping: \frac{A}{B} -> ((A)/(B)).
 */
export function compileLatexMathToAscii(input) {
  let s = resolveInlineUncertain(input);
  if (!s) return "";
  s = s.replace(/\$\$/g, " ").replace(/\$/g, " ");
  s = s.replace(/\\left\s*([([{|])/g, "$1").replace(/\\right\s*([)\]}|])/g, "$1");

  const compileRec = (str, depth = 0) => {
    if (!str || depth > 12) return str;
    let out = "";
    let i = 0;
    while (i < str.length) {
      if (str.startsWith("\\frac", i) && !/[A-Za-z]/.test(str[i + 5] || "")) {
        const [num, p1] = readBraceGroup(str, i + 5);
        const [den, p2] = readBraceGroup(str, p1);
        out += `((${compileRec(num, depth + 1)})/(${compileRec(den, depth + 1)}))`;
        i = p2;
        continue;
      }
      if (str.startsWith("\\sqrt", i) && !/[A-Za-z]/.test(str[i + 5] || "")) {
        let cursor = i + 5;
        while (cursor < str.length && /\s/.test(str[cursor])) cursor++;
        let rootDeg = "2";
        if (str[cursor] === "[") {
          const closeBracket = str.indexOf("]", cursor + 1);
          if (closeBracket > cursor) {
            rootDeg = str.slice(cursor + 1, closeBracket).trim() || "2";
            cursor = closeBracket + 1;
          }
        }
        const [rad, p1] = readBraceGroup(str, cursor);
        out += rootDeg === "2"
          ? `((${compileRec(rad, depth + 1)})**0.5)`
          : `((${compileRec(rad, depth + 1)})**(1/(${compileRec(rootDeg, depth + 1)})))`;
        i = p1;
        continue;
      }
      const txtCmd = str.slice(i).match(/^\\(?:text|mathrm|mathbf|operatorname)\b/);
      if (txtCmd) {
        const [inner, p1] = readBraceGroup(str, i + txtCmd[0].length);
        out += ` ${inner} `;
        i = p1;
        continue;
      }
      if (str[i] === "^") {
        const [sup, p1] = readBraceGroup(str, i + 1);
        const cleanSup = sup.trim();
        if (cleanSup === "\\circ" || cleanSup === "\\degree") out += "°";
        else if (/^[-+]?\d+(?:[.,]\d+)?$/.test(cleanSup)) out += `**(${cleanSup})`;
        else out += `^${cleanSup}`;
        i = p1;
        continue;
      }
      out += str[i];
      i++;
    }
    return out;
  };

  s = compileRec(s, 0);
  s = s
    .replace(/\\(?:times|cdot)\b/g, " * ")
    .replace(/\\div\b/g, " : ")
    .replace(/\\(?:quad|qquad|,|;|:|!)\b/g, " ")
    .replace(/\\%/g, "%")
    .replace(/[{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s;
}

// Each entry: [aliases, dimension, factorToBase, canonicalLabel, caseSensitiveSingleChar]
const UNIT_DEFS = [
  // Speed (base: m/s = 1)
  [["m/s", "m/giây", "m/giay"], "speed", 1, "m/s", false],
  [["km/h", "km/giờ", "km/gio"], "speed", 1000 / 3600, "km/h", false],
  [["km/phút", "km/phut", "km/min"], "speed", 1000 / 60, "km/phút", false],
  [["km/s", "km/giây", "km/giay"], "speed", 1000, "km/s", false],
  [["m/phút", "m/phut", "m/min"], "speed", 1 / 60, "m/phút", false],
  [["cm/s", "cm/giây", "cm/giay"], "speed", 0.01, "cm/s", false],
  // Time (base: s = 1)
  [["ms"], "time", 0.001, "ms", false],
  [["s"], "time", 1, "s", true],
  [["giây", "giay", "sec", "secs", "second", "seconds"], "time", 1, "s", false],
  [["phút", "phut", "min", "mins", "minute", "minutes"], "time", 60, "phút", false],
  [["h"], "time", 3600, "giờ", true],
  [["giờ", "gio", "hr", "hrs", "hour", "hours"], "time", 3600, "giờ", false],
  [["ngày", "ngay", "day", "days"], "time", 86400, "ngày", false],
  // Length (base: m = 1)
  [["km"], "length", 1000, "km", false],
  [["hm"], "length", 100, "hm", false],
  [["dam"], "length", 10, "dam", false],
  [["m"], "length", 1, "m", true],
  [["mét", "met"], "length", 1, "m", false],
  [["dm"], "length", 0.1, "dm", false],
  [["cm"], "length", 0.01, "cm", false],
  [["mm"], "length", 0.001, "mm", false],
  // Mass (base: g = 1)
  [["tấn", "tan"], "mass", 1e6, "tấn", false],
  [["tạ", "ta"], "mass", 1e5, "tạ", false],
  [["yến", "yen"], "mass", 1e4, "yến", false],
  [["kg", "kilôgam", "kilogam"], "mass", 1000, "kg", false],
  [["hg", "lạng"], "mass", 100, "hg", false],
  [["dag"], "mass", 10, "dag", false],
  [["g"], "mass", 1, "g", true],
  [["gam"], "mass", 1, "g", false],
  [["mg"], "mass", 0.001, "mg", false],
  // Area (base: m² = 1)
  [["km2", "km²"], "area", 1e6, "km²", false],
  [["ha", "hecta", "hm2", "hm²"], "area", 1e4, "ha", false],
  [["dam2", "dam²"], "area", 100, "dam²", false],
  [["m2", "m²"], "area", 1, "m²", false],
  [["dm2", "dm²"], "area", 0.01, "dm²", false],
  [["cm2", "cm²"], "area", 1e-4, "cm²", false],
  [["mm2", "mm²"], "area", 1e-6, "mm²", false],
  // Volume (base: lít / dm³ = 1)
  [["m3", "m³"], "volume", 1000, "m³", false],
  [["l", "L"], "volume", 1, "lít", true],
  [["dm3", "dm³", "lít", "lit"], "volume", 1, "lít", false],
  [["cm3", "cm³", "ml", "cc"], "volume", 0.001, "ml", false],
  [["mm3", "mm³"], "volume", 1e-6, "mm³", false],
  // Force / Energy / Pressure / Electrical
  [["kn"], "force", 1000, "kN", false],
  [["N"], "force", 1, "N", true],
  [["kj"], "energy", 1000, "kJ", false],
  [["J"], "energy", 1, "J", true],
  [["kpa"], "pressure", 1000, "kPa", false],
  [["pa"], "pressure", 1, "Pa", false],
  [["kv"], "voltage", 1000, "kV", false],
  [["mv"], "voltage", 0.001, "mV", false],
  [["ka"], "current", 1000, "kA", false],
  [["ma"], "current", 0.001, "mA", false],
];

const UNIT_MAP_EXACT = new Map();
const UNIT_MAP_LOWER = new Map();
for (const [aliases, dim, factor, canonical, exactCase] of UNIT_DEFS) {
  for (const alias of aliases) {
    const info = { dim, factor, canonical, singleChar: alias.length === 1 };
    if (exactCase) {
      UNIT_MAP_EXACT.set(alias, info);
    } else {
      UNIT_MAP_LOWER.set(alias.toLocaleLowerCase(), info);
    }
  }
}

function normalizeUnitToken(rawUnit) {
  const compact = String(rawUnit || "").trim().replace(/\s+/g, "");
  if (!compact) return null;
  if (UNIT_MAP_EXACT.has(compact)) return UNIT_MAP_EXACT.get(compact);
  return UNIT_MAP_LOWER.get(compact.toLocaleLowerCase()) || null;
}

const CONVERSION_KW_RX = /^(?:đổi\s+đơn\s+vị|đổi)\b/iu;

function stripLeadingMathPrefix(seg) {
  let s = String(seg || "").trim();
  // Strip outer unmatched leading '$' when an entire equation "$v = ... = ...$" was split on '='
  const dollarCount = (s.match(/\$/g) || []).length;
  if (dollarCount % 2 === 1 && s.startsWith("$")) {
    s = s.slice(1).trim();
  }
  s = s.replace(
    /^(?:[*•+\-]\s*)?(?:(?:câu|bài)\s*\d+[a-z]?\s*[.:)]?\s*)?(?:[a-z]\)|(?:\d+\s*[.)])(?=\s*[A-Za-zÀ-ỹĐđ]))\s*/iu,
    "",
  );
  s = s.replace(/^[*•+\-]\s+(?=[A-Za-zÀ-ỹĐđ])/u, "");
  const hasConversionKw = CONVERSION_KW_RX.test(s);
  const kwMatch = s.match(
    /^(?:đổi\s+đơn\s+vị|đổi|ta\s+có|suy\s+ra|vậy|mà|với|khi\s+đó|từ\s+đó|do\s+đó|=>|⇔|->|→)\s*:?\s*/iu,
  );
  if (kwMatch) {
    s = s.slice(kwMatch[0].length).trim();
  }
  return { text: s, hasConversionKw };
}

function hasTopLevelAddSub(numPart) {
  const s = String(numPart || "").trim();
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0 && (ch === "+" || ch === "-")) {
      if (s.slice(0, i).trim().length > 0) return true;
    }
  }
  return false;
}

function extractTrailingUnit(expr) {
  const s = String(expr || "").trim();
  if (!s) return { numPart: "", unit: null, unitRaw: "", parenthesizedUnit: false, isPercent: false };

  const pctMatch = s.match(/^(.*?(?:\d|\)))\s*%\s*[.;,]*$/u);
  if (pctMatch) {
    return {
      numPart: pctMatch[1].trim(),
      unit: null,
      unitRaw: "%",
      parenthesizedUnit: false,
      isPercent: true,
    };
  }

  const parenMatch = s.match(
    /^(.*?(?:\d|\))[\d\s)]*)\s*\(\s*([a-zA-Zà-ỹÀ-Ỹ°²³µμ\s]+(?:\s*\/\s*[a-zA-Zà-ỹÀ-Ỹ0-9²³]+)?)\s*\)\s*[.;,]*$/u,
  );
  if (parenMatch) {
    const rawU = parenMatch[2].trim();
    const unit = normalizeUnitToken(rawU);
    return {
      numPart: parenMatch[1].trim(),
      unit,
      unitRaw: rawU,
      parenthesizedUnit: true,
      isPercent: false,
    };
  }

  const bareMatch = s.match(
    /^(.*?(?:\d|\)))\s*([a-zA-Zà-ỹÀ-Ỹ°²³µμ]+(?:\s*\/\s*[a-zA-Zà-ỹÀ-Ỹ0-9²³]+)?)\s*[.;,]*$/u,
  );
  if (bareMatch) {
    const numCandidate = bareMatch[1].trim();
    const rawU = bareMatch[2].trim();
    const glued = !/\s$/.test(bareMatch[1]) && /^[a-zA-Z]$/.test(rawU);
    if (hasTopLevelAddSub(numCandidate)) {
      return { numPart: s, unit: null, unitRaw: rawU, parenthesizedUnit: false, isPercent: false, algebraic: true };
    }
    const unit = normalizeUnitToken(rawU);
    return {
      numPart: numCandidate,
      unit,
      unitRaw: rawU,
      parenthesizedUnit: false,
      gluedSingleLetter: glued,
      isPercent: false,
    };
  }

  return { numPart: s, unit: null, unitRaw: "", parenthesizedUnit: false, isPercent: false };
}

function evalNormalizedTokens(s) {
  if (!s || s.length > 500 || !/^[\d.+\-*/()\s]+$/.test(s))
    return [null, false];
  const hasOp = /[\d)]\s*(?:\*\*|[+\-*/])\s*[\d(]/.test(s),
    tokens = s.match(/(?:\d+(?:\.\d*)?|\.\d+)|\*\*|[()+\-*/]/g) || [];
  if (tokens.length > 180) return [null, false];
  let i = 0;
  function atom() {
    if (tokens[i] === "(") {
      i++;
      const v = add();
      if (tokens[i++] !== ")") throw Error();
      return v;
    }
    const t = tokens[i++];
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(t || "")) throw Error();
    return Number(t);
  }
  function power() {
    let v = atom();
    if (tokens[i] === "**") {
      i++;
      const r = unary();
      if (Math.abs(r) > 12) throw Error();
      v = v ** r;
    }
    return v;
  }
  function unary() {
    if (tokens[i] === "+" || tokens[i] === "-") {
      const sign = tokens[i++] === "-" ? -1 : 1;
      return sign * unary();
    }
    return power();
  }
  function mul() {
    let v = unary();
    while (tokens[i] === "*" || tokens[i] === "/") {
      const op = tokens[i++],
        r = unary();
      v = op === "*" ? v * r : v / r;
    }
    return v;
  }
  function add() {
    let v = mul();
    while (tokens[i] === "+" || tokens[i] === "-") {
      const op = tokens[i++],
        r = mul();
      v = op === "+" ? v + r : v - r;
    }
    return v;
  }
  try {
    const v = add();
    return i === tokens.length && Number.isFinite(v) && Math.abs(v) <= 1e15
      ? [v, hasOp]
      : [null, false];
  } catch {
    return [null, false];
  }
}

function prepareNumericBase(rawNumeric) {
  return String(rawNumeric || "")
    .trim()
    .replace(/^[ .;,]+|[ .;,]+$/g, "")
    .replace(/[×⋅·]/g, "*")
    .replace(/[÷:]/g, "/")
    .replace(/[−–]/g, "-")
    .replace(/(?<=[\d)])\s*[xX]\s*(?=[\d(])/g, "*")
    .replace(/(?<=\d)\s*\.\s+(?=\d)/g, "*")
    .replace(/(?<=\d)\s+\.\s*(?=\d)/g, "*");
}

function evalPureNumeric(rawNumeric) {
  const base = prepareNumericBase(rawNumeric).replace(/(?<=\d),(?=\d)/g, ".");
  return evalNormalizedTokens(base);
}

function candidateValues(rawNumeric, isPercent = false) {
  const base = prepareNumericBase(rawNumeric);
  if (!base) return [];
  const results = [];
  const pushVal = (v, hasOp) => {
    if (v === null) return;
    if (isPercent) {
      results.push({ val: v * 0.01, hasOp, pctScaled: true });
      results.push({ val: v, hasOp, pctRaw: true });
    } else {
      results.push({ val: v, hasOp });
    }
  };

  const [v1, op1] = evalNormalizedTokens(base.replace(/(?<=\d),(?=\d)/g, "."));
  pushVal(v1, op1);

  // Handwritten flat notation: when ':' or '÷' precedes a slash fraction ("6:8/60", "6 : 8/60", "6 : 8 / 60"),
  // group the slash fraction BEFORE converting ':'/'÷' to '/', so 6 : 8/60 means 6 / (8/60) = 45 (not 0.0125),
  // while "6/2 : 15" remains (6/2) / 15 = 0.2.
  const rawStr = String(rawNumeric || "");
  if (/[:÷]/.test(rawStr) && /\//.test(rawStr)) {
    const colonPreserved = rawStr.replace(
      /([:÷]\s*)(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)(?!\s*\/\s*\d)/g,
      "$1($2/$3)",
    );
    if (colonPreserved !== rawStr) {
      const groupedBase = prepareNumericBase(colonPreserved);
      const [vc, opc] = evalNormalizedTokens(groupedBase.replace(/(?<=\d),(?=\d)/g, "."));
      pushVal(vc, opc);
    }
  }
  const fractionGrouped = base.replace(
    /(?<![\d.,/])(\d+(?:[.,]\d+)?)\/(\d+(?:[.,]\d+)?)(?![\d.,]|\/\d)/g,
    "($1/$2)",
  );
  if (fractionGrouped !== base) {
    const [vf, opf] = evalNormalizedTokens(fractionGrouped.replace(/(?<=\d),(?=\d)/g, "."));
    pushVal(vf, opf);
  }

  if (/\d\.\d/.test(base)) {
    if (/\b\d{1,3}(?:\.\d{3})+\b/.test(base)) {
      const vnThousands = base
        .replace(/\b(\d{1,3})((?:\.\d{3})+)\b/g, (_, head, rest) => head + rest.replace(/\./g, ""))
        .replace(/(?<=\d),(?=\d)/g, ".");
      const [v2, op2] = evalNormalizedTokens(vnThousands);
      pushVal(v2, op2);
    }
    const vnDotMul = base
      .replace(/(?<=\d)\.(?=\d)/g, "*")
      .replace(/(?<=\d),(?=\d)/g, ".");
    const [v3, op3] = evalNormalizedTokens(vnDotMul);
    pushVal(v3, op3);
  }
  return results;
}

export function mathValue(input) {
  const compiled = compileLatexMathToAscii(input);
  const { text } = stripLeadingMathPrefix(compiled);
  const extracted = extractTrailingUnit(text);
  if (extracted.algebraic) return [null, false];
  if (extracted.unitRaw && !extracted.unit && !extracted.parenthesizedUnit && !extracted.isPercent) {
    return [null, false];
  }
  const [v, hasOp] = evalPureNumeric(extracted.numPart);
  if (v === null) return [null, false];
  return [extracted.isPercent ? v * 0.01 : v, hasOp];
}

function parseMathSegment(rawSeg) {
  const { text: origClean, hasConversionKw } = stripLeadingMathPrefix(rawSeg);
  const origTrimmed = origClean.replace(/[.;,]+$/g, "").trim();
  if (!origTrimmed) return null;
  const compiledSeg = compileLatexMathToAscii(origTrimmed);
  if (!compiledSeg) return null;
  const extracted = extractTrailingUnit(compiledSeg);
  if (extracted.algebraic) return null;
  if (extracted.unitRaw && !extracted.unit && !extracted.parenthesizedUnit && !extracted.isPercent) {
    return null;
  }
  const cands = candidateValues(extracted.numPart, extracted.isPercent);
  if (!cands.length) return null;
  return {
    raw: String(rawSeg || "").trim(),
    origClean: origTrimmed,
    clean: origTrimmed.replace(/\$/g, "").trim() || compiledSeg,
    val: cands[0].val,
    hasOp: cands.some((c) => c.hasOp),
    candidates: cands,
    unit: extracted.unit,
    unitRaw: extracted.unitRaw,
    parenthesizedUnit: extracted.parenthesizedUnit,
    gluedSingleLetter: Boolean(extracted.gluedSingleLetter),
    isPercent: extracted.isPercent,
    hasConversionKw,
  };
}

function formatComputed(val, unitLabel = "") {
  const rounded = Math.round(val * 1e4) / 1e4;
  return unitLabel ? `${String(rounded).replace(".", ",")} ${unitLabel}` : rounded;
}

function balanceDollarSpan(line, startIdx, endIdx) {
  let a = startIdx;
  let b = endIdx;
  let slice = line.slice(a, b);
  const dollars = (slice.match(/\$/g) || []).length;
  if (dollars % 2 === 1) {
    // If opening '$' sits right before 'a', include it to balance
    if (a > 0 && line[a - 1] === "$") {
      a -= 1;
      slice = line.slice(a, b);
    } else {
      // Otherwise trim before the stray closing '$' inside the RHS (e.g. "\frac{6}{2} : 15 = 45$ km/h" -> "\frac{6}{2} : 15 = 45")
      const lastDollar = slice.lastIndexOf("$");
      if (lastDollar > 0) {
        b = a + lastDollar;
        slice = line.slice(a, b);
      }
    }
  }
  return slice.trim();
}

function extractExactSpan(line, leftOrig, rightOrig) {
  if (!line || !leftOrig || !rightOrig) return "";
  const lIdx = line.indexOf(leftOrig);
  if (lIdx < 0) return "";
  const afterLeft = lIdx + leftOrig.length;
  const rIdx = line.indexOf(rightOrig, afterLeft);
  if (rIdx < 0) return "";
  const between = line.slice(afterLeft, rIdx);
  if (/^\s*=\s*$/.test(between) || !/[;,]/.test(between)) {
    return balanceDollarSpan(line, lIdx, rIdx + rightOrig.length);
  }
  return "";
}

function checkUnitPair(L, R, lineHasConversionContext) {
  if (!L.unit || !R.unit || L.unit.dim !== R.unit.dim) return null;
  if (L.unit.factor === R.unit.factor && !L.hasOp && !R.hasOp) return null;
  if (
    L.gluedSingleLetter &&
    R.gluedSingleLetter &&
    L.unit.singleChar &&
    R.unit.singleChar &&
    !lineHasConversionContext &&
    !L.parenthesizedUnit &&
    !R.parenthesizedUnit
  ) {
    return null;
  }

  for (const lc of L.candidates) {
    for (const rc of R.candidates) {
      const expected = (lc.val * L.unit.factor) / R.unit.factor;
      const tol = Math.max(0.035 * Math.max(Math.abs(expected), Math.abs(rc.val)), 0.015);
      if (Math.abs(expected - rc.val) <= tol) {
        return null;
      }
    }
  }
  return (L.candidates[0].val * L.unit.factor) / R.unit.factor;
}

export function mathContradictions(value) {
  const issues = [],
    seen = new Set();
  for (const rawLine of String(value || "").split(/\r?\n/)) {
    const statements = rawLine.split(/\s*;\s*/);
    for (const stmt of statements) {
      const line = stmt.trim();
      if (!line || !line.includes("=")) continue;
      const rawSegs = line.split(/(?<![<>!≈])=(?!=)/).map((s) => s.trim());
      if (rawSegs.length < 2) continue;
      const parsed = rawSegs.map(parseMathSegment);
      const lineHasConversionContext =
        CONVERSION_KW_RX.test(line) ||
        parsed.some((p) => p?.hasConversionKw || p?.parenthesizedUnit || (p?.unit && !p.unit.singleChar));

      for (let i = 0; i < parsed.length - 1; i++) {
        const L = parsed[i],
          R = parsed[i + 1];
        if (!L || !R) continue;

        if (L.unit && R.unit) {
          const expectedInRight = checkUnitPair(L, R, lineHasConversionContext);
          const key = `${L.origClean}=${R.origClean}`;
          if (expectedInRight !== null && !seen.has(key)) {
            seen.add(key);
            const rUnitLabel = R.unitRaw || R.unit.canonical;
            const span = extractExactSpan(rawLine.trim(), L.origClean, R.origClean);
            issues.push({
              line: rawLine.trim(),
              expression: L.clean,
              computed: formatComputed(expectedInRight, rUnitLabel),
              student_result: R.clean,
              ...(span ? { span } : {}),
              kind: "unit_conversion",
            });
          }
          continue;
        }

        if (L.unit && !R.unit) {
          continue;
        }

        if (L.unitRaw && !L.isPercent) continue;
        if (!L.candidates.some((c) => c.hasOp)) continue;

        let anyMatch = false;
        for (const lc of L.candidates) {
          if (!lc.hasOp) continue;
          for (const rc of R.candidates) {
            if (L.isPercent && R.isPercent && Boolean(lc.pctScaled) !== Boolean(rc.pctScaled)) continue;
            const tol = Math.max(0.05 * Math.max(Math.abs(lc.val), Math.abs(rc.val)), 0.02);
            if (Math.abs(lc.val - rc.val) <= tol) {
              anyMatch = true;
              break;
            }
          }
          if (anyMatch) break;
        }

        const key = `${L.origClean}=${R.origClean}`;
        if (!anyMatch && !seen.has(key)) {
          seen.add(key);
          const primaryL = L.candidates.find((c) => c.hasOp) || L.candidates[0];
          const primaryR = R.candidates[0];
          const span = extractExactSpan(rawLine.trim(), L.origClean, R.origClean);
          issues.push({
            line: rawLine.trim(),
            expression: L.clean,
            computed: L.isPercent
              ? formatComputed(primaryL.pctScaled ? primaryL.val * 100 : primaryL.val, "%")
              : Math.round(primaryL.val * 1e6) / 1e6,
            student_result: R.isPercent
              ? R.clean
              : Math.round(primaryR.val * 1e6) / 1e6,
            ...(span ? { span } : {}),
          });
        }
      }

      for (let i = 0; i < parsed.length - 2; i++) {
        const L = parsed[i];
        if (!L?.unit) continue;
        let j = i + 1;
        while (j < parsed.length && parsed[j] && !parsed[j].unit) j++;
        if (j > i + 1 && j < parsed.length && parsed[j]?.unit) {
          const R = parsed[j];
          const expectedInRight = checkUnitPair(L, R, lineHasConversionContext);
          const key = `${L.origClean}=${R.origClean}`;
          if (expectedInRight !== null && !seen.has(key)) {
            seen.add(key);
            const rUnitLabel = R.unitRaw || R.unit.canonical;
            const span = extractExactSpan(rawLine.trim(), L.origClean, R.origClean);
            issues.push({
              line: rawLine.trim(),
              expression: L.clean,
              computed: formatComputed(expectedInRight, rUnitLabel),
              student_result: R.clean,
              ...(span ? { span } : {}),
              kind: "unit_conversion",
            });
          }
        }
      }
    }
  }
  return issues;
}

const COMMON_STEM_CONSTANTS = new Set([
  "0", "0.5", "0.25", "0.1", "0.01", "0.001", "1", "2", "3", "4", "6", "8", "9.8", "9.81",
  "10", "12", "16", "22.4", "24", "24.79", "27", "32", "35.5", "36", "40", "44", "56", "60",
  "64", "100", "180", "273", "360", "1000", "3600", "3.6", "3.14", "3.1416",
]);

function extractNumberTokens(str) {
  const cleaned = compileLatexMathToAscii(str).replace(/(?<=\d),(?=\d)/g, ".");
  return (cleaned.match(/\b\d+(?:\.\d+)?\b/g) || []).map((n) => String(Number(n)));
}

/**
 * 0-token JS cross-check: flags numbers substituted on the LHS of a calculation line
 * that never appeared in the question prompt, prior student lines, or common unit/STEM constants.
 */
export function findUnexplainedOcrNumbers(ocrText, questionText = "") {
  const qStr = String(questionText || "").trim();
  if (!qStr) return [];
  const known = new Set([...COMMON_STEM_CONSTANTS, ...extractNumberTokens(qStr)]);
  const hints = [];
  const lines = String(ocrText || "")
    .replace(/\[ĐÃ GẠCH BỎ:[^\]]*\]/giu, " ")
    .split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (!line.includes("=")) {
      for (const n of extractNumberTokens(line)) known.add(n);
      continue;
    }
    const segs = line.split(/(?<![<>!≈])=(?!=)/).map((s) => s.trim());
    // Check operational LHS segments (excluding final RHS result, which is newly computed!)
    for (let i = 0; i < segs.length - 1; i++) {
      const seg = segs[i];
      const compiled = compileLatexMathToAscii(seg);
      const { text } = stripLeadingMathPrefix(compiled);
      const { numPart } = extractTrailingUnit(text);
      const [, hasOp] = evalPureNumeric(numPart);
      if (hasOp) {
        const nums = extractNumberTokens(numPart);
        for (const n of nums) {
          if (!known.has(n) && Number(n) > 1) {
            const cleanDisp = seg.replace(/^\$+|\$+$/g, "").trim();
            if (cleanDisp.length >= 3) {
              hints.push({
                text: cleanDisp,
                number: n.replace(".", ","),
                reason: `Con số "${n.replace(".", ",")}" trong phép thay số chưa thấy xuất hiện ở đề bài hoặc bước trên — GV liếc kiểm tra`,
              });
            }
          }
        }
      }
    }
    // After inspecting the line, add all numbers produced on this line into known pool for subsequent lines
    for (const n of extractNumberTokens(line)) known.add(n);
  }
  return hints;
}

