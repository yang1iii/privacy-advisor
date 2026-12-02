/* E-Commerce Privacy Decision-Making Tool
 * ORCS 4201, Fall 2026 — Junhao Che, Yi Yang, Diana Chu
 *
 * Part 1: decision engine (pure functions; also runs under Node for testing).
 * Part 2: user interface (runs only in the browser).
 *
 * All decision logic lives in rules.json. This file only:
 *   - evaluates the JSON conditions against the user's answers,
 *   - computes the numeric / situational parameters named by "calc" in rules.json,
 *   - renders questions and recommendation cards.
 */
'use strict';

(function (root) {
  /* =====================================================================
   * PART 1 — ENGINE
   * ===================================================================== */

  const PRI = { required: 3, recommended: 2, consider: 1 };
  const PRI_LABEL = { required: 'Essential', recommended: 'Recommended', consider: 'Consider' };
  const DP_RELEASE = ['dp_central', 'dp_local', 'dp_synth'];
  const PERSONAL = ['direct_id', 'quasi_id', 'card', 'financial', 'location', 'purchase', 'browsing',
    'device_id', 'sensitive', 'children', 'biometric'];
  const SENSITIVE = ['card', 'financial', 'location', 'sensitive', 'children', 'biometric'];
  const EXTERNAL = ['merchants', 'advertisers', 'partners', 'public'];

  const DERIVED_LABEL = {
    _external: 'Data or results go outside the company',
    _personal: 'The flow contains personal data',
    _sensitive: 'The flow contains sensitive data',
    _ccpa: 'CCPA/CPRA applies',
    _dp: 'A DP release technique is recommended'
  };
  const SHORT = {
    co_jur: 'Customers in', co_ccpa: 'CCPA threshold met', co_kids: 'Serves children under 13',
    data: 'Data', individual_needed: 'Individual-level data needed', dimensionality: 'Attributes per person',
    data_location: 'Data held', n: 'Customers in flow', purpose: 'Purpose', queries: 'Outputs produced',
    individual_decisions: 'Decisions about individuals', recipients: 'Recipients', user_trust: 'Customers trust platform with raw data',
    recipient_controls: 'Recipients bound by contract', legal_basis: 'Legal basis', sells_shares: 'Sold / shared for ads',
    retention: 'Retention period', cross_border: 'EU data leaves the EU', accuracy: 'Accuracy needed',
    budget: 'Budget', expertise: 'Expertise', small_groups: 'Small-group breakdowns'
  };

  const arr = v => (Array.isArray(v) ? v : (v === undefined || v === null || v === '' ? [] : [v]));
  const has = (a, q, v) => arr(a[q]).includes(v);
  const hasAny = (a, q, vs) => arr(a[q]).some(x => vs.includes(x));

  /* ---------- condition evaluation ---------- */
  function test(c, a) {
    if (c.always) return true;
    if (c.all) return c.all.every(x => test(x, a));
    if (c.any) return c.any.some(x => test(x, a));
    if (c.not) return !test(c.not, a);
    const v = a[c.q];
    if ('has' in c) return arr(v).includes(c.has);
    if ('hasAny' in c) return arr(v).some(x => c.hasAny.includes(x));
    if ('only' in c) { const xs = arr(v); return xs.length > 0 && xs.every(x => c.only.includes(x)); }
    if ('in' in c) return v !== undefined && c.in.includes(v);
    if ('eq' in c) return v === c.eq;
    if ('gte' in c) return Number(v) >= c.gte;
    if ('lt' in c) return Number(v) < c.lt;
    throw new Error('Unknown condition: ' + JSON.stringify(c));
  }

  /* ---------- human-readable conditions (for rule table and "why") ---------- */
  function makeDescriber(R) {
    const qmap = {};
    [...R.companyQuestions, ...R.flowQuestions].forEach(q => { qmap[q.id] = q; });
    const opt = (qid, v) => {
      const q = qmap[qid];
      const o = q && q.options && q.options.find(o => o.v === v);
      return o ? o.l : String(v);
    };
    const name = qid => SHORT[qid] || (qmap[qid] && qmap[qid].label) || qid;
    const quote = s => '“' + s + '”';

    function describe(c, neg) {
      if (c.always) return neg ? 'Never' : 'Always (every flow)';
      if (c.all) return c.all.map(x => describe(x, neg)).join(neg ? ' OR ' : ' AND ');
      if (c.any) return '(' + c.any.map(x => describe(x, neg)).join(neg ? ' AND ' : ' OR ') + ')';
      if (c.not) return describe(c.not, !neg);
      if (c.q[0] === '_') {
        const positive = ('eq' in c) ? c.eq === true : true;
        return (positive !== !!neg) ? DERIVED_LABEL[c.q] : 'NOT: ' + DERIVED_LABEL[c.q];
      }
      const n = name(c.q);
      if ('has' in c) return `${n} ${neg ? 'does not include' : 'includes'} ${quote(opt(c.q, c.has))}`;
      if ('hasAny' in c) return `${n} ${neg ? 'includes none of' : 'includes any of'} ${c.hasAny.map(v => quote(opt(c.q, v))).join(', ')}`;
      if ('only' in c) return `${n} ${neg ? 'is not only' : 'is only'} ${c.only.map(v => quote(opt(c.q, v))).join(', ')}`;
      if ('in' in c) return `${n} ${neg ? 'is not' : 'is'} ${c.in.map(v => quote(opt(c.q, v))).join(' or ')}`;
      if ('eq' in c) return `${n} ${neg ? '≠' : '='} ${quote(opt(c.q, c.eq))}`;
      if ('gte' in c) return `${n} ${neg ? '<' : '≥'} ${c.gte.toLocaleString('en-US')}`;
      if ('lt' in c) return `${n} ${neg ? '≥' : '<'} ${c.lt.toLocaleString('en-US')}`;
      return JSON.stringify(c);
    }

    // A "fact" is a satisfied atomic condition phrased with the user's actual answer.
    function fact(c, a) {
      if (c.q[0] === '_') return DERIVED_LABEL[c.q] + (c.eq === false ? ': no' : '');
      const n = name(c.q);
      if ('hasAny' in c) {
        const hit = arr(a[c.q]).filter(x => c.hasAny.includes(x));
        return `${n} includes ${hit.map(v => quote(opt(c.q, v))).join(', ')}`;
      }
      if ('in' in c || 'eq' in c) return `${n} = ${quote(opt(c.q, a[c.q]))}`;
      if ('gte' in c || 'lt' in c) return `${n} = ${Number(a[c.q]).toLocaleString('en-US')}`;
      return describe(c, false);
    }

    function trace(c, a) {
      if (c.always) return { ok: true, facts: [] };
      if (c.all) {
        const rs = c.all.map(x => trace(x, a));
        const ok = rs.every(r => r.ok);
        return { ok, facts: ok ? rs.flatMap(r => r.facts) : [] };
      }
      if (c.any) {
        const rs = c.any.map(x => trace(x, a));
        return { ok: rs.some(r => r.ok), facts: rs.filter(r => r.ok).flatMap(r => r.facts) };
      }
      if (c.not) {
        const ok = !test(c.not, a);
        return { ok, facts: ok ? [describe(c.not, true)] : [] };
      }
      const ok = test(c, a);
      return { ok, facts: ok ? [fact(c, a)] : [] };
    }

    return { describe, trace, opt, name, qmap };
  }

  /* ---------- formatting helpers ---------- */
  function fmt(x) {
    if (!isFinite(x)) return '∞';
    if (x >= 100) return Math.round(x).toLocaleString('en-US');
    if (x >= 10) return x.toFixed(1);
    if (x >= 1) return x.toFixed(2).replace(/\.?0+$/, '');
    return x.toPrecision(2);
  }
  function sci(x) {
    const e = Math.floor(Math.log10(x));
    const m = x / Math.pow(10, e);
    const sup = String(e).replace(/[-0-9]/g, ch => '⁻⁰¹²³⁴⁵⁶⁷⁸⁹'['-0123456789'.indexOf(ch)]);
    return (Math.abs(m - 1) < 1e-9 ? '' : m.toFixed(1) + '×') + '10' + sup;
  }

  /* ---------- epsilon heuristics (documented in the paper, Section 5.4) ---------- */
  function epsTier(a) {
    const pub = has(a, 'recipients', 'public');
    const sens = a._sensitive || has(a, 'data', 'children');
    let t;
    if (pub || sens) t = { tier: 'public or sensitive', lo: 0.1, hi: 1, pick: 0.5 };
    else if (a._external) t = { tier: 'shared with outside recipients under contract', lo: 0.5, hi: 2, pick: 1 };
    else t = { tier: 'internal use only', lo: 1, hi: 4, pick: 2 };
    if (a.accuracy === 'moderate') t.pick = t.lo === 0.1 ? 0.25 : t.lo;
    if (a.accuracy === 'exact') t.pick = t.hi;
    return t;
  }
  const releasesPerYear = a => (a.queries === 'periodic' ? 52 : a.queries === 'interactive' ? null : 1);

  /* ---------- calculators referenced by "calc" in rules.json ---------- */
  const CALCS = {
    lawful_basis(a) {
      const m = {
        ops: 'Operations: Art. 6(1)(b), necessary to perform the contract.',
        analytics: 'Internal analytics: Art. 6(1)(f) legitimate interests, with a documented balancing test.',
        stats_release: 'Aggregate statistics: legitimate interests; results that are truly anonymous fall outside GDPR (Recital 26, 162).',
        record_release: 'Record-level release: needs consent or a strong legitimate-interest case, unless the released data is truly anonymous.',
        ml_training: 'Model training: legitimate interests with an easy opt-out; consent if tracking cookies or sensitive data feed the model.',
        personalization: 'Personalization: legitimate interests for first-party recommendations with an opt-out; consent where it relies on tracking cookies (ePrivacy).',
        marketing: 'Marketing: consent for tracking-based ads; customers may always object to direct marketing (Art. 21(2)).',
        joint: 'Joint analysis with another company: usually consent (matching with a third party is unexpected); joint-controller arrangement (Art. 26) if both decide purposes.'
      };
      const out = arr(a.purpose).map(p => m[p]).filter(Boolean);
      if (has(a, 'data', 'sensitive') || has(a, 'data', 'biometric')) out.push('Special-category data (health, religion, biometrics): explicit consent under Art. 9(2)(a).');
      return out.length ? out.join(' ') : 'Select a purpose to get a suggested basis.';
    },

    retention(a) {
      const out = [];
      if (has(a, 'data', 'browsing') || has(a, 'data', 'device_id')) out.push('raw clickstream and device identifiers: 90 days to 13 months, then keep only aggregates');
      if (has(a, 'data', 'location')) out.push('precise location: days to weeks (only as long as delivery or the service needs it)');
      if (has(a, 'data', 'purchase')) out.push('order records: as long as tax and accounting law requires (often 6-10 years) in a restricted archive; remove from analytics and model training after 2-3 years');
      if (has(a, 'data', 'card')) out.push('card numbers: never stored by you (tokens only); CVV never stored at all');
      if (has(a, 'data', 'children')) out.push("children's data: delete as soon as the activity is complete (COPPA written retention policy)");
      if (!out.length) out.push('tie each dataset to its purpose and delete or aggregate when the purpose is met');
      return 'Suggested starting points: ' + out.join('; ') + '. Automate deletion and record the period in the privacy notice.';
    },

    key_mgmt(a) {
      if (a._sensitive || a.budget === 'high')
        return 'HSM-backed keys (FIPS 140-3) through a cloud KMS or dedicated HSM; envelope encryption; master-key rotation at least yearly; dual control for key administration; separate keys per data domain (payments, customer profile, analytics).';
      return 'Cloud KMS-managed keys with envelope encryption and automatic yearly rotation; key administrators separate from data users; separate keys per environment and data domain.';
    },

    token_design(a) {
      if (a.expertise === 'expert' && a.budget === 'high')
        return 'You could run your own token service, but the default is still vault-based tokens from your PCI-compliant processor. Run your own (vault-based, or vaultless with format-preserving encryption FF1) only if you must route cards to several processors, and then the token service and its keys are fully in PCI scope.';
      return 'Vault-based tokens issued by your PCI DSS-compliant payment processor (the processor keeps the card in its vault). Do not run your own vault or vaultless (format-preserving encryption) scheme without specialist staff: that puts the token service and keys back into full PCI scope.';
    },

    pseudo_method(a) {
      const base = 'Replace direct identifiers with random surrogate IDs or HMAC-SHA256(secret key, ID), with the key in the KMS and the identity mapping in a separate service. ';
      if (a._external || has(a, 'purpose', 'joint'))
        return base + 'Use a different key per recipient, so two recipients cannot join their datasets on your pseudonyms, and never send plain-hashed emails.';
      return base + 'Analytics and training tables contain only pseudonyms.';
    },

    quasi_ids(a) {
      const q = [];
      if (has(a, 'data', 'quasi_id')) q.push('ZIP code → first 3 digits', 'birth date / age → 10-year band', 'gender');
      if (has(a, 'data', 'location')) q.push('location → city or region');
      if (has(a, 'data', 'purchase')) q.push('order dates → month', 'total spend → bands', 'rare items → category');
      if (has(a, 'data', 'device_id')) q.push('IP address → drop or truncate');
      return q.length ? q.join('; ') + '. Also treat as quasi-identifiers any column the recipient could find in another dataset.' : 'Identify every column that could be matched with outside data.';
    },

    k_value(a) {
      const sens = a._sensitive;
      const k = a._external ? 10 : 5;
      let s = `k ≥ ${k}` + (sens ? ', ℓ ≥ 3 distinct sensitive values per group (or t-closeness, t ≤ 0.2)' : ', plus ℓ-diversity (ℓ ≥ 2) for any sensitive column') + '.';
      if (Number(a.n) < 10000) s += ` With only ${Number(a.n).toLocaleString('en-US')} customers, expect heavy suppression; check whether the remaining data is still useful.`;
      return s + ' No value of k gives a formal guarantee: the release still relies on the contract.';
    },

    eps_central(a) {
      const t = epsTier(a);
      const err = Math.log(20) / t.pick;
      return `ε ≈ ${t.lo}–${t.hi} per release (${t.tier}); start at ε = ${t.pick}. ` +
        `For a count query (Δf = 1) the noise is Lap(1/ε) = Lap(${fmt(1 / t.pick)}): the error is within ±${fmt(err)} with 95% probability (ln(1/β)·Δf/ε, β = 0.05). ` +
        `Context: theory suggests ε ≤ 1; deployments use 1-10; smaller ε means stronger privacy and more noise (Lecture 6, 8). Tune with the calculator below.`;
    },

    delta(a) {
      const n = Math.max(1, Number(a.n) || 1);
      const d = Math.pow(10, Math.floor(Math.log10(1 / (10 * n))));
      return `δ ≤ ${sci(d)}: it must be much smaller than 1/n = ${sci(1 / n)}. With δ = 1/n, a mechanism could publish one random customer's record and still count as DP (Lecture 6). Laplace-based releases are pure ε-DP (δ = 0).`;
    },

    mechanism(a) {
      const out = ['Counts and histograms: Laplace mechanism. If each customer falls in one bucket (disjoint histogram), Δf = 1 however many buckets there are; if a customer can appear in up to c buckets, cap it at c and use Δf = c.'];
      if (has(a, 'data', 'purchase')) out.push('Sums such as revenue: clip each customer’s contribution to a cap C (e.g. the 99th percentile of spend) and add Lap(C/ε); an unclipped sum has unbounded sensitivity. Averages: noisy sum ÷ noisy count.');
      out.push('Top-k (best-selling categories or products): Exponential mechanism or report-noisy-max, with score = count and Δq = 1.');
      if (has(a, 'recipients', 'merchants')) out.push("Merchant dashboards: compute each merchant's numbers from its own customers and give each dashboard its own budget. Customers who buy from many merchants appear in several dashboards, so bound how many merchants one customer can contribute to in each period.");
      return out.join(' ');
    },

    budget(a) {
      const t = epsTier(a);
      if (a.queries === 'one_time')
        return `One release: spend the whole budget once. If it contains k separate tables that each touch the same customers, give each ε/k (basic composition: k mechanisms at ε each are kε-DP).`;
      if (a.queries === 'periodic') {
        const year = 52 * t.pick;
        return `Weekly releases at ε = ${t.pick} each add up to ${fmt(year)} per year if the same customers appear every week (composition). ` +
          `Set an annual cap first (e.g. ε_year ≈ ${fmt(Math.max(t.hi * 2, 4))}) and derive the weekly ε ≈ ${fmt(Math.max(t.hi * 2, 4) / 52)}, or release monthly instead of weekly. ` +
          `The tension between this and the per-release starting point is the real privacy–accuracy decision; a privacy-budget committee should make it explicitly. Budget 'resets' (a fresh ε every period) are sound only when each period covers different people or events (event-level privacy). Otherwise they hide a growing total, so proceed with caution and document the user-level total.`;
      }
      return `Interactive queries: fix a total budget (e.g. ε_total ≈ ${fmt(t.hi * 2)} per year), track every query with a privacy accountant and refuse queries when the budget is used up. ` +
        `Allocate budget to teams through a privacy-budget committee that weighs business value (Lecture 8). The best design is often to spend the budget once on a DP synthetic dataset or a fixed set of tables, which analysts can then query freely (post-processing is free).`;
    },

    eps_local(a) {
      return 'ε ≈ 1–4 per customer per reporting period. Randomized response with two fair coins is ε = ln 3 ≈ 1.1 (Lecture 6). Limit how often a device reports, because repeated reports compose; deployments such as Apple and Google RAPPOR cap the reports per day.';
    },

    local_n_check(a) {
      const n = Math.max(1, Number(a.n) || 1);
      const eps = Math.log(3);
      const p = Math.exp(eps) / (1 + Math.exp(eps));
      const se = Math.sqrt(p * (1 - p)) / ((2 * p - 1) * Math.sqrt(n));
      const msg = `With n = ${n.toLocaleString('en-US')} reports at ε = ln 3, the standard error of an estimated proportion is about ±${fmt(100 * se)} percentage points (≈ 0.87/√n).`;
      return n < 100000
        ? msg + ' That is a small population for local DP: only very common values will be visible. Consider central DP with a trusted curator, or secure aggregation, instead.'
        : msg + ' This population is large enough for frequency estimates of common values.';
    },

    eps_ml(a) {
      const strict = a._external || a._sensitive;
      return (strict ? 'ε ≈ 1–3' : 'ε ≈ 3–8') + ' for the whole training run (user-level), with δ ≤ 1/(10n). ' +
        'Retraining on the same customers spends budget again, so account for each retraining. Expect some accuracy loss, mostly on rare items and small groups.';
    },

    mpc_threat(a) {
      const adv = has(a, 'recipients', 'advertisers');
      return (adv
        ? 'The counterpart is an advertiser with a commercial incentive to learn your customers, so use protocols secure against malicious parties, or at least PSI-cardinality with malicious security. '
        : 'Honest-but-curious security is acceptable if the partner is contract-bound and runs audited code; otherwise require malicious security. ') +
        'Fix the computation in advance (e.g. weekly conversion counts per campaign), use a neutral third compute party where possible, and remember that MPC protects inputs, not outputs.';
    },

    fl_config(a) {
      return 'Sample at least a few hundred to a few thousand devices per round; use secure aggregation so the server sees only the sum; DP-FedAvg: clip each device update to norm C (around the median update norm) and add Gaussian noise to the sum (noise multiplier ~1), accounting user-level ε over the whole training (aim for single digits). Add update-norm and anomaly checks against poisoning.';
    },

    fl_worth(a) {
      const n = Number(a.n) || 0;
      const reasons = [];
      if (n < 100000) reasons.push(`only ${n.toLocaleString('en-US')} customers: too few devices per round for secure aggregation and DP to work well`);
      if (a.expertise === 'none') reasons.push('no in-house ML/crypto specialists');
      if (a.budget === 'low') reasons.push('a low budget (FL needs on-device training, orchestration and monitoring)');
      if (reasons.length)
        return 'Probably not worth it: ' + reasons.join('; ') + '. Alternatives: collect only aggregated or local-DP reports, or train centrally with DP-SGD on minimized data with consent.';
      return 'Likely worth it: many devices, the resources to run it, and customers who expect their data to stay on the device.';
    }
  };

  /* ---------- derive helper variables and hide answers to hidden questions ---------- */
  function derive(R, company, flowAnswers) {
    const a = Object.assign({}, company, flowAnswers);
    if (!has(a, 'co_jur', 'ca')) delete a.co_ccpa;
    a._ccpa = has(a, 'co_jur', 'ca') && a.co_ccpa !== 'no';
    a._external = hasAny(a, 'recipients', EXTERNAL);
    a._personal = hasAny(a, 'data', PERSONAL);
    a._sensitive = hasAny(a, 'data', SENSITIVE);
    a.n = Math.max(1, Number(a.n) || 1);
    R.flowQuestions.forEach(q => { if (q.showIf && !test(q.showIf, a)) delete a[q.id]; });
    return a;
  }

  function apply(R, a, D) {
    const recs = {}, avoid = {}, notes = { legal: [], social: [], risk: [] }, params = [], fired = [];
    for (const rule of R.rules) {
      const tr = D.trace(rule.when, a);
      if (!tr.ok) continue;
      fired.push(rule.id);
      for (const e of rule.then) {
        if (e.rec) {
          const r = recs[e.rec] || (recs[e.rec] = { id: e.rec, priority: e.priority, reasons: [], params: [], cautions: [] });
          if (PRI[e.priority] > PRI[r.priority]) r.priority = e.priority;
          if (!r.reasons.some(x => x.rule === rule.id))
            r.reasons.push({ rule: rule.id, because: rule.because, facts: tr.facts, source: rule.source });
        } else if (e.param) {
          params.push({ tech: e.param, key: e.key, value: e.value, calc: e.calc, rule: rule.id });
        } else if (e.avoid) {
          const x = avoid[e.avoid] || (avoid[e.avoid] = { id: e.avoid, label: e.label, why: [], rules: [], facts: [] });
          if (!x.why.includes(e.why)) x.why.push(e.why);
          x.rules.push(rule.id);
          tr.facts.forEach(f => { if (!x.facts.includes(f)) x.facts.push(f); });
        } else if (e.note) {
          if (!notes[e.note].some(n => n.text === e.text)) notes[e.note].push({ text: e.text, rule: rule.id, facts: tr.facts });
        }
      }
    }
    // attach parameters to recommended technologies (first rule wins for a given key)
    for (const p of params) {
      const targets = p.tech === 'dp_any' ? DP_RELEASE.filter(t => recs[t]) : [p.tech];
      for (const t of targets) {
        const r = recs[t];
        if (!r || r.params.some(x => x.key === p.key)) continue;
        const value = p.calc ? CALCS[p.calc](a) : p.value;
        r.params.push({ key: p.key, value, rule: p.rule, calc: p.calc });
      }
    }
    // a technology that one rule recommends and another advises against: keep it, show a caution
    for (const id of Object.keys(avoid)) {
      if (recs[id]) { recs[id].cautions.push(...avoid[id].why); delete avoid[id]; }
    }
    return { recs, avoid: Object.values(avoid), notes, fired };
  }

  function run(R, company, flowAnswers) {
    const D = makeDescriber(R);
    const a = derive(R, company, flowAnswers);
    a._dp = false;
    const first = apply(R, a, D);
    a._dp = DP_RELEASE.some(t => first.recs[t]);
    const res = apply(R, a, D);
    res.answers = a;
    // order: layer, then priority, then catalog order
    const order = Object.keys(R.technologies);
    res.list = Object.values(res.recs).sort((x, y) =>
      (R.technologies[x.id].layer - R.technologies[y.id].layer) ||
      (PRI[y.priority] - PRI[x.priority]) ||
      (order.indexOf(x.id) - order.indexOf(y.id)));
    // residual risks: what the recommended technologies do not protect
    const seen = new Set();
    res.residual = [];
    res.list.forEach(r => (R.technologies[r.id].notProtects || []).forEach(t => {
      if (!seen.has(t)) { seen.add(t); res.residual.push({ text: t, tech: r.id }); }
    }));
    return res;
  }

  function defaultsFor(questions) {
    const o = {};
    questions.forEach(q => { o[q.id] = Array.isArray(q.default) ? q.default.slice() : q.default; });
    return o;
  }

  const Engine = { test, run, derive, makeDescriber, CALCS, PRI, PRI_LABEL, defaultsFor, fmt, epsTier, releasesPerYear };

  if (typeof module !== 'undefined' && module.exports) { module.exports = Engine; return; }
  root.PrivacyEngine = Engine;

  /* =====================================================================
   * PART 2 — USER INTERFACE
   * ===================================================================== */

  const STORE = 'privacy-advisor-state-v1';
  let R = null, S = null, D = null, state = null;

  const $ = (sel, el) => (el || document).querySelector(sel);
  const esc = s => String(s === undefined || s === null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const uid = () => Math.random().toString(36).slice(2, 9);

  function save() { try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) { /* private mode */ } }
  function load() {
    try { const s = JSON.parse(localStorage.getItem(STORE)); if (s && s.company && Array.isArray(s.flows)) return s; } catch (e) { /* ignore */ }
    return null;
  }
  function freshState() {
    return { step: 1, active: null, company: defaultsFor(R.companyQuestions), flows: [] };
  }
  function newFlow(name, answers, summary) {
    return { id: uid(), name: name || 'New data flow', summary: summary || '', answers: Object.assign(defaultsFor(R.flowQuestions), JSON.parse(JSON.stringify(answers || {}))) };
  }
  function loadCaseStudy() {
    const cs = S.caseStudy;
    state = freshState();
    state.company = Object.assign(defaultsFor(R.companyQuestions), JSON.parse(JSON.stringify(cs.company)));
    state.flows = cs.flows.map(k => newFlow(S.templates[k].name, S.templates[k].answers, S.templates[k].summary));
    state.active = state.flows[0].id;
    state.step = 4;
    save();
  }

  /* ---------- routing ---------- */
  const VIEWS = ['advisor', 'technologies', 'rules', 'flowchart', 'about'];
  function currentView() { const h = location.hash.replace('#', ''); return VIEWS.includes(h) ? h : 'advisor'; }
  function render() {
    const v = currentView();
    document.querySelectorAll('.nav a').forEach(a => a.classList.toggle('active', a.getAttribute('href') === '#' + v));
    const main = $('#main');
    if (v === 'advisor') main.innerHTML = viewAdvisor();
    if (v === 'technologies') main.innerHTML = viewTechnologies();
    if (v === 'rules') main.innerHTML = viewRules();
    if (v === 'flowchart') { main.innerHTML = viewFlowchart(); renderMermaid(); }
    if (v === 'about') main.innerHTML = viewAbout();
    if (v === 'advisor' && state.step === 4) initCalculators();
  }

  /* ---------- advisor ---------- */
  const STEPS = ['Company profile', 'Data flows', 'Questions per flow', 'Recommendations'];

  function viewAdvisor() {
    const st = state.step;
    const stepper = `<ol class="stepper">${STEPS.map((s, i) => `
      <li class="${i + 1 === st ? 'current' : ''} ${i + 1 < st ? 'done' : ''}">
        <button data-act="step" data-step="${i + 1}" ${i + 1 > 2 && !state.flows.length ? 'disabled' : ''}><span class="num">${i + 1}</span>${s}</button>
      </li>`).join('')}</ol>`;
    const toolbar = `<div class="toolbar no-print">
      <button class="btn ghost" data-act="case">Load case study (LumaMart)</button>
      <button class="btn ghost" data-act="reset">Start over</button>
    </div>`;
    let body = '';
    if (st === 1) body = stepCompany();
    if (st === 2) body = stepFlows();
    if (st === 3) body = stepQuestions();
    if (st === 4) body = stepResults();
    return `<div class="advisor-head no-print"><div>
        <h1>Which privacy technologies does each data flow need?</h1>
        <p class="lead">Describe your company once, list its data flows, answer five groups of questions per flow (A: data, B: purpose, C: recipients, D: law, E: constraints), and get a recommendation card for each flow.</p>
      </div>${toolbar}</div>${stepper}${body}`;
  }

  function questionHTML(q, val, scope) {
    const name = `${scope}:${q.id}`;
    let input = '';
    if (q.type === 'text' || q.type === 'number') {
      input = `<input class="input" type="${q.type}" ${q.min !== undefined ? `min="${q.min}"` : ''} data-q="${q.id}" data-scope="${scope}" value="${esc(val)}" placeholder="${q.type === 'number' ? 'e.g. 100000' : ''}">`;
    } else {
      const multi = q.type === 'multi';
      input = `<div class="chips" role="${multi ? 'group' : 'radiogroup'}">${q.options.map(o => {
        const on = multi ? arr(val).includes(o.v) : val === o.v;
        return `<label class="chip ${on ? 'on' : ''}">
          <input type="${multi ? 'checkbox' : 'radio'}" name="${esc(name)}" data-q="${q.id}" data-scope="${scope}" value="${esc(o.v)}" ${on ? 'checked' : ''}>
          <span class="chip-l">${esc(o.l)}</span>${o.hint ? `<span class="chip-h">${esc(o.hint)}</span>` : ''}
        </label>`;
      }).join('')}</div>`;
    }
    return `<div class="q" id="q-${q.id}">
      <div class="q-label">${esc(q.label)}${q.type === 'multi' ? ' <span class="muted">(choose all that apply)</span>' : ''}</div>
      ${q.help ? `<div class="q-help"><span class="why">Why we ask</span> ${esc(q.help)}</div>` : ''}
      ${input}
    </div>`;
  }

  function stepCompany() {
    const a = Object.assign({}, state.company);
    const qs = R.companyQuestions.filter(q => !q.showIf || test(q.showIf, a));
    return `<section class="panel">
      <h2>Step 1 · Company profile</h2>
      <p class="muted">Answered once; applies to every data flow.</p>
      ${qs.map(q => questionHTML(q, state.company[q.id], 'co')).join('')}
      <div class="nav-row"><span></span><button class="btn primary" data-act="step" data-step="2">Next: data flows →</button></div>
    </section>`;
  }

  function flowComplete(f) {
    return arr(f.answers.data).length > 0 && arr(f.answers.purpose).length > 0 && arr(f.answers.recipients).length > 0;
  }

  function stepFlows() {
    const tpl = Object.entries(S.templates).map(([k, t]) => `<option value="${k}">${esc(t.name)}</option>`).join('');
    const list = state.flows.length ? state.flows.map((f, i) => `
      <li class="flow-item">
        <span class="flow-num">${i + 1}</span>
        <input class="input flow-name" data-flowname="${f.id}" value="${esc(f.name)}" aria-label="Flow name">
        <span class="status ${flowComplete(f) ? 'ok' : 'todo'}">${flowComplete(f) ? 'answered' : 'needs answers'}</span>
        <button class="btn small" data-act="edit" data-id="${f.id}">Answer questions</button>
        <button class="btn small ghost" data-act="dup" data-id="${f.id}" title="Duplicate">Duplicate</button>
        <button class="btn small danger" data-act="del" data-id="${f.id}" title="Delete">Delete</button>
      </li>`).join('') : `<li class="empty">No data flows yet. Add one below, or start from a template.</li>`;
    return `<section class="panel">
      <h2>Step 2 · Data flows</h2>
      <p class="muted">A data flow is one way information moves through the company (collected, stored, processed or shared) for one purpose. One company needs different protections for different flows, so each flow is evaluated separately.</p>
      <ul class="flow-list">${list}</ul>
      <div class="add-row">
        <div class="add-box">
          <label class="small-label">Add a blank flow</label>
          <div class="inline"><input id="newFlowName" class="input" placeholder="e.g. Email marketing to past buyers"><button class="btn" data-act="add">Add</button></div>
        </div>
        <div class="add-box">
          <label class="small-label">…or start from a template</label>
          <div class="inline"><select id="tplSel" class="input">${tpl}</select><button class="btn" data-act="addtpl">Add template</button></div>
        </div>
      </div>
      <div class="nav-row"><button class="btn ghost" data-act="step" data-step="1">← Back</button>
        <button class="btn primary" data-act="step" data-step="3" ${state.flows.length ? '' : 'disabled'}>Next: answer questions →</button></div>
    </section>`;
  }

  function activeFlow() {
    let f = state.flows.find(f => f.id === state.active);
    if (!f && state.flows.length) { f = state.flows[0]; state.active = f.id; }
    return f;
  }

  function flowTabs(stepTarget) {
    return `<div class="tabs no-print">${state.flows.map((f, i) => `
      <button class="tab ${f.id === state.active ? 'on' : ''}" data-act="${stepTarget}" data-id="${f.id}">
        <span class="flow-num">${i + 1}</span>${esc(f.name)}${flowComplete(f) ? '' : ' <span class="dot" title="Needs answers"></span>'}</button>`).join('')}</div>`;
  }

  function stepQuestions() {
    const f = activeFlow();
    if (!f) return `<section class="panel"><p>Add a data flow first.</p></section>`;
    const a = derive(R, state.company, f.answers);
    const idx = state.flows.indexOf(f);
    const sections = Object.entries(R.sections).map(([sid, sname]) => {
      const qs = R.flowQuestions.filter(q => q.section === sid && (!q.showIf || test(q.showIf, a)));
      return `<div class="qsection"><h3><span class="sec-letter">${sid}</span>${esc(sname)}</h3>${qs.map(q => questionHTML(q, f.answers[q.id], 'flow')).join('')}</div>`;
    }).join('');
    const next = idx < state.flows.length - 1
      ? `<button class="btn primary" data-act="qflow" data-id="${state.flows[idx + 1].id}">Next flow: ${esc(state.flows[idx + 1].name)} →</button>`
      : `<button class="btn primary" data-act="step" data-step="4">See recommendations →</button>`;
    return `${flowTabs('qflow')}
    <section class="panel">
      <h2>Step 3 · ${esc(f.name)}</h2>
      ${f.summary ? `<p class="muted">${esc(f.summary)}</p>` : ''}
      ${flowComplete(f) ? '' : '<p class="warn">Choose at least one option for data (A), purpose (B) and recipients (C).</p>'}
      ${sections}
      <div class="nav-row"><button class="btn ghost" data-act="step" data-step="2">← Data flows</button>${next}</div>
    </section>`;
  }

  /* ---------- results ---------- */
  function computeAll() {
    return state.flows.map(f => ({ flow: f, res: flowComplete(f) ? run(R, state.company, f.answers) : null }));
  }

  const PRI_ICON = { required: '●', recommended: '◐', consider: '○' };

  function matrixHTML(all) {
    const used = new Set();
    all.forEach(x => x.res && x.res.list.forEach(r => used.add(r.id)));
    all.forEach(x => x.res && x.res.avoid.forEach(v => { if (R.technologies[v.id]) used.add(v.id); }));
    const techs = Object.keys(R.technologies).filter(t => used.has(t))
      .sort((x, y) => R.technologies[x].layer - R.technologies[y].layer);
    const head = techs.map(t => `<th class="rot"><div><span>${esc(R.technologies[t].name)}</span></div></th>`).join('');
    const rows = all.map((x, i) => {
      const cells = techs.map(t => {
        if (!x.res) return '<td></td>';
        const r = x.res.recs[t];
        if (r) return `<td class="cell ${r.priority}" title="${esc(PRI_LABEL[r.priority])}">${PRI_ICON[r.priority]}</td>`;
        if (x.res.avoid.some(v => v.id === t)) return `<td class="cell avoid" title="Not recommended">✕</td>`;
        return '<td></td>';
      }).join('');
      return `<tr><th class="rowh"><a href="#advisor" data-act="jump" data-id="${x.flow.id}">${i + 1}. ${esc(x.flow.name)}</a></th>${cells}</tr>`;
    }).join('');
    const layerRow = (() => {
      let out = '<tr class="layer-row"><td></td>', cur = null, span = 0;
      const flush = () => { if (cur) out += `<td colspan="${span}" class="L${cur}">${esc(R.layers[cur].short)}</td>`; };
      techs.forEach(t => { const L = R.technologies[t].layer; if (L !== cur) { flush(); cur = L; span = 1; } else span++; });
      flush();
      return out + '</tr>';
    })();
    return `<div class="matrix-wrap"><table class="matrix"><thead><tr><th></th>${head}</tr>${layerRow}</thead><tbody>${rows}</tbody></table></div>
      <p class="legend"><span class="cell required">●</span> Essential &nbsp; <span class="cell recommended">◐</span> Recommended &nbsp; <span class="cell consider">○</span> Consider &nbsp; <span class="cell avoid">✕</span> Not recommended</p>`;
  }

  function answerChips(a) {
    const show = ['data', 'purpose', 'recipients'];
    return show.map(q => `<div class="kv"><span class="k">${esc(SHORT[q])}</span> ${arr(a[q]).map(v => `<span class="tag">${esc(D.opt(q, v))}</span>`).join('')}</div>`).join('') +
      `<div class="kv"><span class="k">Trust</span> <span class="tag">${esc(D.opt('user_trust', a.user_trust))}</span>
       <span class="k">Accuracy</span> <span class="tag">${esc(D.opt('accuracy', a.accuracy))}</span>
       <span class="k">Customers</span> <span class="tag">${Number(a.n).toLocaleString('en-US')}</span></div>`;
  }

  function techBlock(r, flowId) {
    const t = R.technologies[r.id];
    const isDP = ['dp_central', 'dp_synth'].includes(r.id);
    const open = t.layer === 3 || r.id === 'tokenization' || r.cautions.length > 0;
    return `<details class="tech"${open ? ' open' : ''}>
      <summary><span class="badge ${r.priority}">${PRI_LABEL[r.priority]}</span><span class="tname">${esc(t.name)}</span><span class="cat">${esc(t.category)}</span></summary>
      <div class="tech-body">
        <div class="why-box"><div class="h4">Why this is recommended for this flow</div><ul>${r.reasons.map(x => `<li>${esc(x.because)}
          ${x.facts.length ? `<div class="facts">Based on your answers: ${x.facts.map(f => `<span class="fact">${esc(f)}</span>`).join(' ')}</div>` : ''}
          <span class="rule-id" title="${esc(x.source || '')}">${esc(x.rule)}</span></li>`).join('')}</ul></div>
        ${r.cautions.length ? `<div class="caution"><b>Caution.</b> ${r.cautions.map(esc).join(' ')}</div>` : ''}
        <div class="two">
          <div><div class="h4">How it works</div><p>${esc(t.how)}</p><p class="example"><b>Example.</b> ${esc(t.example)}</p></div>
          <div><div class="h4">Implementation guidance</div>
            ${r.params.length ? `<dl class="params">${r.params.map(p => `<dt>${esc(p.key)}</dt><dd>${esc(p.value)}</dd>`).join('')}</dl>` : ''}
            <ol class="steps">${t.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>
          </div>
        </div>
        ${isDP ? calculatorHTML(flowId + '-' + r.id) : ''}
        <div class="two small">
          <div><div class="h4 ok">Protects against</div><ul>${t.protects.map(s => `<li>${esc(s)}</li>`).join('')}</ul></div>
          <div><div class="h4 no">Does not protect against</div><ul>${t.notProtects.map(s => `<li>${esc(s)}</li>`).join('')}</ul></div>
        </div>
        <div class="sources">Sources: ${t.sources.map(esc).join('; ')}</div>
      </div>
    </details>`;
  }

  function calculatorHTML(id) {
    const f = state.flows.find(x => id.startsWith(x.id));
    const a = derive(R, state.company, f.answers);
    const t = epsTier(a);
    const rel = releasesPerYear(a);
    return `<div class="calc no-print-controls" data-calc="${id}" data-eps="${t.pick}" data-rel="${rel || 0}">
      <div class="h4">Privacy–accuracy calculator (Laplace mechanism, counts)</div>
      <div class="calc-grid">
        <label>ε per release <input type="range" min="-2" max="1" step="0.01" value="${Math.log10(t.pick)}" data-role="eps"> <b data-role="epsv"></b></label>
        <label>Smallest group reported (e.g. sales of a small merchant) <input type="number" min="1" value="50" data-role="group" class="input tiny"></label>
        <label>Sensitivity Δf (max contribution per customer) <input type="number" min="1" value="1" data-role="sens" class="input tiny"></label>
      </div>
      <div class="calc-out" data-role="out"></div>
    </div>`;
  }

  function updateCalc(el) {
    const eps = Math.pow(10, Number($('[data-role=eps]', el).value));
    const g = Math.max(1, Number($('[data-role=group]', el).value) || 1);
    const sens = Math.max(1, Number($('[data-role=sens]', el).value) || 1);
    const rel = Number(el.dataset.rel);
    const b = sens / eps, e95 = Math.log(20) * b;
    $('[data-role=epsv]', el).textContent = fmt(eps);
    const minGroup = e95 / 0.1;
    $('[data-role=out]', el).innerHTML = `
      <div class="stat"><span>Noise scale b = Δf/ε</span><b>${fmt(b)}</b></div>
      <div class="stat"><span>95% error bound ±ln(20)·b</span><b>±${fmt(e95)}</b></div>
      <div class="stat"><span>Relative error for a group of ${g.toLocaleString('en-US')}</span><b class="${e95 / g > 0.1 ? 'bad' : 'good'}">±${fmt(100 * e95 / g)}%</b></div>
      <div class="stat"><span>Smallest group with ≤10% error</span><b>${fmt(minGroup)}</b></div>
      <div class="stat"><span>Privacy loss e^ε (max change in odds of any outcome)</span><b>×${fmt(Math.exp(eps))}</b></div>
      ${rel > 1 ? `<div class="stat"><span>Total ε over ${rel} releases/year if the same customers appear each time</span><b>${fmt(eps * rel)}</b></div>` : ''}`;
  }
  function initCalculators() { document.querySelectorAll('.calc').forEach(updateCalc); }

  function flowCard(x, i) {
    const f = x.flow, res = x.res;
    if (!res) return `<section class="card"><h2>${i + 1}. ${esc(f.name)}</h2><p class="warn">This flow is missing answers for data, purpose or recipients. <a href="#advisor" data-act="qflow" data-id="${f.id}">Answer the questions</a>.</p></section>`;
    const layers = [1, 2, 3].map(L => {
      const items = res.list.filter(r => R.technologies[r.id].layer === L);
      return `<div class="layer L${L}"><div class="layer-h"><b>${esc(R.layers[L].name)}</b><span>${esc(R.layers[L].desc)}</span></div>
        ${items.length ? items.map(r => techBlock(r, f.id)).join('') : '<p class="muted pad">Nothing extra needed at this layer for this flow.</p>'}</div>`;
    }).join('');
    const glance = [1, 2, 3].map(L => `<div class="glance-col L${L}"><div class="glance-h">${esc(R.layers[L].short)}</div>${res.list.filter(r => R.technologies[r.id].layer === L)
      .map(r => `<span class="pill ${r.priority}">${PRI_ICON[r.priority]} ${esc(R.technologies[r.id].name)}</span>`).join('') || '<span class="muted">—</span>'}</div>`).join('');
    const avoid = res.avoid.length ? `<div class="box avoid-box"><div class="h4">Not recommended for this flow</div><ul>${res.avoid.map(v => `<li><b>${esc(v.label || (R.technologies[v.id] && R.technologies[v.id].name) || v.id)}.</b> ${v.why.map(esc).join(' ')}
        ${v.facts.length ? `<div class="facts">Based on your answers: ${v.facts.map(f => `<span class="fact">${esc(f)}</span>`).join(' ')}</div>` : ''}<span class="rule-id">${v.rules.join(', ')}</span></li>`).join('')}</ul></div>` : '';
    const noteBox = (kind, title) => res.notes[kind].length ? `<div class="box note-${kind}"><div class="h4">${title}</div><ul>${res.notes[kind].map(n => `<li>${esc(n.text)} <span class="rule-id">${n.rule}</span></li>`).join('')}</ul></div>` : '';
    return `<section class="card" id="card-${f.id}">
      <div class="card-h"><div><div class="eyebrow">Recommendation card · flow ${i + 1}</div><h2>${esc(f.name)}</h2>${f.summary ? `<p class="muted">${esc(f.summary)}</p>` : ''}</div>
        <div class="no-print actions"><button class="btn small ghost" data-act="expand" data-id="${f.id}">Expand all</button><button class="btn small ghost" data-act="collapse" data-id="${f.id}">Collapse all</button><button class="btn small ghost" data-act="qflow" data-id="${f.id}">Edit answers</button></div></div>
      <div class="answers">${answerChips(res.answers)}</div>
      <div class="glance">${glance}</div>
      ${noteBox('risk', 'Conflicts and risks to resolve')}
      ${layers}
      ${avoid}
      <div class="two">${noteBox('legal', 'Legal notes')}${noteBox('social', 'Social considerations: trust, fairness, transparency')}</div>
      <div class="box residual"><div class="h4">What this solution does not protect (remaining risks)</div><ul>${res.residual.map(r => `<li>${esc(r.text)} <span class="muted">(${esc(R.technologies[r.tech].name)})</span></li>`).join('')}</ul></div>
      <div class="fired">Rules applied: ${res.fired.join(', ')}</div>
    </section>`;
  }

  function stepResults() {
    const all = computeAll();
    if (!all.length) return `<section class="panel"><p>Add data flows first.</p></section>`;
    const co = state.company;
    return `<section class="panel results-head">
        <div class="card-h"><div><div class="eyebrow">Report</div><h2>Privacy recommendations${co.co_name ? ' for ' + esc(co.co_name) : ''}</h2>
          <p class="muted">Customers in: ${arr(co.co_jur).map(v => esc(D.opt('co_jur', v))).join(', ') || '—'}. ${state.flows.length} data flow${state.flows.length > 1 ? 's' : ''}. Generated ${new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}.</p></div>
          <div class="no-print actions">
            <button class="btn" data-act="print">Print / save as PDF</button>
            <button class="btn ghost" data-act="md">Download report (.md)</button>
            <button class="btn ghost" data-act="export">Export answers (.json)</button>
            <label class="btn ghost">Import answers<input type="file" accept="application/json" id="importFile" hidden></label>
          </div></div>
        <h3>Overview: technologies per data flow</h3>
        ${matrixHTML(all)}
        <p class="muted small">Each flow gets three layers of protection: a <b>legal and policy baseline</b>, <b>protection of the data the company holds</b>, and <b>protection of outputs that leave the company</b>. A single technology is rarely enough. The cards below explain each recommendation with the answers that triggered it, suggested parameters and the remaining risks.</p>
      </section>
      ${all.map(flowCard).join('')}
      <p class="disclaimer">This tool gives structured starting points based on course material, regulations and industry guidance. It is not legal advice; confirm legal conclusions with counsel and validate parameters with a privacy engineer.</p>`;
  }

  /* ---------- markdown export ---------- */
  function toMarkdown() {
    const all = computeAll();
    const L = [];
    L.push(`# Privacy recommendations${state.company.co_name ? ' — ' + state.company.co_name : ''}`, '');
    L.push(`Customers in: ${arr(state.company.co_jur).map(v => D.opt('co_jur', v)).join(', ')}`, '');
    all.forEach((x, i) => {
      L.push(`## ${i + 1}. ${x.flow.name}`, '');
      if (!x.res) { L.push('_Incomplete answers._', ''); return; }
      const a = x.res.answers;
      L.push('**Answers:** ' + R.flowQuestions.filter(q => a[q.id] !== undefined).map(q => `${SHORT[q.id]}: ${arr(a[q.id]).map(v => q.options ? D.opt(q.id, v) : v).join(', ')}`).join('; '), '');
      [1, 2, 3].forEach(Lr => {
        const items = x.res.list.filter(r => R.technologies[r.id].layer === Lr);
        if (!items.length) return;
        L.push(`### ${R.layers[Lr].name}`, '');
        items.forEach(r => {
          const t = R.technologies[r.id];
          L.push(`- **${t.name}** (${PRI_LABEL[r.priority]})`);
          r.reasons.forEach(z => L.push(`  - Why: ${z.because}${z.facts.length ? ' — based on: ' + z.facts.join('; ') : ''} [${z.rule}]`));
          r.params.forEach(p => L.push(`  - ${p.key}: ${p.value}`));
          r.cautions.forEach(c => L.push(`  - Caution: ${c}`));
        });
        L.push('');
      });
      if (x.res.avoid.length) { L.push('### Not recommended', ''); x.res.avoid.forEach(v => L.push(`- **${v.label || R.technologies[v.id].name}**: ${v.why.join(' ')} [${v.rules.join(', ')}]`)); L.push(''); }
      [['risk', 'Conflicts and risks'], ['legal', 'Legal notes'], ['social', 'Social considerations']].forEach(([k, h]) => {
        if (x.res.notes[k].length) { L.push(`### ${h}`, ''); x.res.notes[k].forEach(n => L.push(`- ${n.text} [${n.rule}]`)); L.push(''); }
      });
      L.push('### What this does not protect', '');
      x.res.residual.forEach(r => L.push(`- ${r.text} (${R.technologies[r.tech].name})`));
      L.push('', `_Rules applied: ${x.res.fired.join(', ')}_`, '');
    });
    return L.join('\n');
  }

  function download(name, text, type) {
    const blob = new Blob([text], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  /* ---------- reference views ---------- */
  function viewTechnologies() {
    const cats = {};
    Object.entries(R.technologies).forEach(([id, t]) => { (cats[t.category] = cats[t.category] || []).push([id, t]); });
    return `<section class="panel"><h1>Technologies covered</h1>
      <p class="lead">All four course topics (anonymization, differential privacy, cryptography, law and policy) plus two additional technologies from our own research: <b>tokenization</b> and <b>federated learning</b>. Each one is a category of techniques with its own implementation decisions.</p>
      <div class="toc">${Object.keys(cats).map(c => `<a href="#technologies" data-act="scroll" data-target="cat-${esc(c.replace(/\W+/g, '-'))}">${esc(c)}</a>`).join('')}</div></section>
      ${Object.entries(cats).map(([c, list]) => `<section class="panel" id="cat-${esc(c.replace(/\W+/g, '-'))}"><h2>${esc(c)}</h2>
        ${list.map(([id, t]) => `<details class="tech"><summary><span class="tname">${esc(t.name)}</span><span class="cat">${esc(R.layers[t.layer].short)}</span></summary>
          <div class="tech-body"><div class="two"><div><div class="h4">How it works</div><p>${esc(t.how)}</p><p class="example"><b>Example.</b> ${esc(t.example)}</p></div>
          <div><div class="h4">Implementation steps</div><ol class="steps">${t.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol></div></div>
          <div class="two small"><div><div class="h4 ok">Protects against</div><ul>${t.protects.map(s => `<li>${esc(s)}</li>`).join('')}</ul></div>
          <div><div class="h4 no">Does not protect against</div><ul>${t.notProtects.map(s => `<li>${esc(s)}</li>`).join('')}</ul></div></div>
          <div class="sources">Sources: ${t.sources.map(esc).join('; ')}</div></div></details>`).join('')}</section>`).join('')}`;
  }

  function effectText(e) {
    if (e.rec) return `<span class="pill ${e.priority}">${PRI_ICON[e.priority]} ${esc(R.technologies[e.rec].name)}</span>`;
    if (e.avoid) return `<span class="pill avoid">✕ ${esc(e.label || R.technologies[e.avoid].name)}</span>`;
    if (e.param) return `<span class="param-t">Parameter for ${esc(e.param === 'dp_any' ? 'DP release' : R.technologies[e.param].name)}: <i>${esc(e.key)}</i>${e.calc ? ' (computed from answers)' : ''}</span>`;
    if (e.note) return `<span class="param-t">${esc({ legal: 'Legal note', social: 'Social note', risk: 'Risk note' }[e.note])}</span>`;
    return '';
  }

  function viewRules() {
    const qrow = (q, scope) => `<tr><td><code>${q.id}</code></td><td>${scope}</td><td>${esc(q.label)}${q.showIf ? `<div class="muted small">Shown if: ${esc(D.describe(q.showIf))}</div>` : ''}</td><td>${q.options ? q.options.map(o => esc(o.l)).join(' · ') : esc(q.type)}</td></tr>`;
    return `<section class="panel"><h1>Decision rules</h1>
      <p class="lead">The full logic of the tool, generated live from <code>rules.json</code>, so the website and the written report (Appendices A and B) always use the same rules. Each rule fires when its condition holds and adds recommendations, parameters, "not recommended" entries or notes. When several rules recommend the same technology, the highest priority wins and all reasons are shown.</p>
      <div class="no-print"><button class="btn" data-act="print">Print rule table</button></div></section>
      <section class="panel"><h2>Appendix A · Question list</h2>
      <table class="rtable"><thead><tr><th>ID</th><th>Group</th><th>Question</th><th>Options</th></tr></thead><tbody>
      ${R.companyQuestions.map(q => qrow(q, 'Company')).join('')}
      ${R.flowQuestions.map(q => qrow(q, q.section + ' · ' + R.sections[q.section])).join('')}</tbody></table>
      <p class="muted small">Derived variables: ${Object.entries(DERIVED_LABEL).map(([k, v]) => `<code>${k}</code> = ${esc(v)}`).join('; ')}.</p></section>
      <section class="panel"><h2>Appendix B · Decision-rule table (${R.rules.length} rules)</h2>
      <table class="rtable"><thead><tr><th>ID</th><th>When</th><th>Then</th><th>Reason</th><th>Source</th></tr></thead><tbody>
      ${R.rules.map(r => `<tr><td><b>${r.id}</b><div class="muted small">${esc(r.group)}</div></td><td>${esc(D.describe(r.when))}</td><td>${r.then.map(effectText).join('<br>')}</td><td>${esc(r.because)}</td><td class="small">${esc(r.source)}</td></tr>`).join('')}
      </tbody></table></section>`;
  }

  const MERMAID_A = `flowchart TD
  S(["Start: company profile<br/>where customers are · CCPA threshold · children"]) --> F["List the company's data flows<br/>payments · dashboards · recommendations · partner sharing"]
  F --> Q["For EACH flow answer A-E<br/>A data · B purpose · C recipients · D law · E constraints"]
  Q --> L1["LAYER 1 · Legal and policy baseline<br/>minimization · retention · contracts"]
  L1 --> EU{"EU customers?"}
  EU -- yes --> GD["GDPR: lawful basis per purpose<br/>DPIA if high-risk · SCCs/DPF for transfers"]
  EU -- no --> CA
  GD --> CA{"CCPA applies AND data sold/shared<br/>or sent to advertisers?"}
  CA -- yes --> OPT["Do Not Sell or Share link<br/>honor Global Privacy Control"]
  CA -- no --> KID
  OPT --> KID{"Children under 13?"}
  KID -- yes --> COP["COPPA: verifiable parental consent<br/>no behavioral ads"]
  KID -- no --> L2
  COP --> L2["LAYER 2 · Protect the data held<br/>TLS · encryption at rest + KMS · access control"]
  L2 --> PAN{"Payment card data?"}
  PAN -- yes --> TOK["Tokenization via PCI processor<br/>hosted fields · never store CVV · PCI DSS"]
  PAN -- no --> IDS
  TOK --> IDS{"Identifiers used for analytics,<br/>ML or sharing?"}
  IDS -- yes --> PS["Pseudonymize: keyed HMAC<br/>still personal data"]
  IDS -- no --> NEXT
  PS --> NEXT(["Continue to Layer 3 (Part 2)"])
  classDef l1 fill:#eef2ff,stroke:#4f46e5,color:#1e1b4b
  classDef l2 fill:#ecfeff,stroke:#0e7490,color:#083344
  classDef dec fill:#fff,stroke:#64748b,color:#0f172a
  class L1,GD,OPT,COP l1
  class L2,TOK,PS l2
  class EU,CA,KID,PAN,IDS dec`;

  const MERMAID_B = `flowchart LR
  L3{"LAYER 3<br/>What is the output<br/>of this flow?"}
  L3 -- "operations only" --> OPS["Layers 1-2 suffice<br/>no DP / anonymization"]
  L3 -- "aggregate statistics" --> TR{"Customers trust platform<br/>with raw data?"}
  TR -- yes --> CDP["Central DP<br/>choose ε, δ ≪ 1/n, budget"]
  TR -- no --> LDP["Local DP<br/>needs large n"]
  L3 -- "record-level data" --> RD{"Few attributes AND<br/>contract-bound AND<br/>not public?"}
  RD -- yes --> KA["DP synthetic data preferred<br/>k-anonymity + ℓ-diversity<br/>only with contract"]
  RD -- no --> SYN["DP synthetic data / DP tables<br/>k-anonymity NOT recommended"]
  L3 -- "ML model" --> ML{"Data on devices, or<br/>customers distrust<br/>central collection?"}
  ML -- yes --> FL["Federated learning<br/>+ secure aggregation + DP"]
  ML -- no --> SGD["DP-SGD training"]
  L3 -- "joint with another company" --> JT["PSI / MPC for the computation<br/>+ DP on the output"]
  L3 -- "personalization" --> PER["No DP on a customer's own profile<br/>consent · access control<br/>DP/FL for the shared model"]
  CDP --> CHK{"Small groups or<br/>exact accuracy?"}
  LDP --> CHK
  SYN --> CHK
  KA --> CHK
  SGD --> CHK
  FL --> CHK
  JT --> CHK
  CHK -- "small groups" --> FAIR["Fairness: coarser buckets,<br/>more ε, publish intervals"]
  CHK -- exact --> SPLIT["Split: exact internal path<br/>+ DP for released outputs"]
  CHK -- neither --> OUT
  FAIR --> OUT(["Recommendation card<br/>technologies · parameters · reasons<br/>legal & social notes · remaining risks"])
  SPLIT --> OUT
  OPS --> OUT
  PER --> OUT
  classDef l3 fill:#f0fdf4,stroke:#15803d,color:#052e16
  classDef dec fill:#fff,stroke:#64748b,color:#0f172a
  class CDP,LDP,KA,SYN,FL,SGD,JT,PER,OPS l3
  class L3,TR,RD,ML,CHK dec`;

  function viewFlowchart() {
    return `<section class="panel"><h1>Decision flowchart</h1>
      <p class="lead">A printable summary of the same logic the website applies to each data flow. The website applies more detailed rules (see <a href="#rules">Decision rules</a>); this chart shows the main path.</p>
      <div class="no-print"><button class="btn" data-act="print">Print flowchart</button></div>
      <h2 class="fc-h">Part 1 · Legal baseline and protecting the data (Layers 1-2)</h2>
      <div class="mermaid-box"><pre class="mermaid" id="mermaidA">${esc(MERMAID_A)}</pre></div>
      <h2 class="fc-h">Part 2 · Protecting the outputs (Layer 3)</h2>
      <div class="mermaid-box"><pre class="mermaid" id="mermaidB">${esc(MERMAID_B)}</pre></div></section>`;
  }
  function renderMermaid() {
    const go = () => {
      const els = [[$('#mermaidA'), MERMAID_A], [$('#mermaidB'), MERMAID_B]].filter(x => x[0]);
      if (!els.length) return;
      if (!window.mermaid) { els[0][0].insertAdjacentHTML('afterend', '<p class="muted">Diagram library not loaded (offline?). The Mermaid source is shown instead.</p>'); return; }
      els.forEach(([el, src]) => { el.textContent = src; el.removeAttribute('data-processed'); });
      window.mermaid.run({ nodes: els.map(x => x[0]) }).catch(err => els[0][0].insertAdjacentHTML('afterend', `<p class="warn">Could not draw the diagram: ${esc(err.message)}</p>`));
    };
    if (window.mermaid) go(); else window.addEventListener('mermaid-ready', go, { once: true });
  }

  function viewAbout() {
    return `<section class="panel prose"><h1>About this tool</h1>
      <p class="lead">An interactive decision-making tool that helps an e-commerce company choose privacy-preserving technologies for each of its data flows, and decide how to implement them. Final project for ORCS 4201 Policy for Privacy Technologies (Columbia University, Fall 2026), by Junhao Che, Yi Yang and Diana Chu.</p>
      <h2>How the decision criteria were chosen</h2>
      <ul>
        <li><b>Course material.</b> The questions mirror those asked in the homework cases. Who sees the data and whether they are trusted (central vs. local DP, Lecture 8). Whether the output is aggregate or individual (DP is for aggregates, Lecture 1, 6). How many queries are answered (reconstruction attacks, Lecture 4, 9). How high-dimensional the data is (linkage attacks on Netflix and AOL, Lecture 3, 5). Whether several parties hold the data (MPC, Lecture 13-15). Which laws apply (Lecture 17-19).</li>
        <li><b>Regulations.</b> GDPR, CCPA/CPRA, COPPA and the PCI DSS industry standard decide the legal baseline and when de-identified data is outside the law.</li>
        <li><b>Industry guidance and deployments.</b> PCI tokenization guidelines, NIST key-management guidance, the 2020 Census, Apple and Google local DP, LinkedIn and Uber central DP, and federated learning at Google.</li>
      </ul>
      <h2>Three layers of protection</h2>
      <p>No single technology protects a data flow end to end: encryption does nothing for statistics that are published, and DP does nothing for a stolen database. Every recommendation card therefore combines <b>(1)</b> a legal and policy baseline, <b>(2)</b> protection of the data at rest, in transit and in use, and <b>(3)</b> protection of any output that leaves the company.</p>
      <h2>Course takeaways built into the rules</h2>
      <ul>
        <li>Anonymization alone is never the right answer; k-anonymity is suggested only for low-dimensional releases to contract-bound recipients, and always with a warning.</li>
        <li>DP is great for aggregate analysis and not for individual analysis. Implementation details (ε, δ, sensitivity, budget, resets) matter critically.</li>
        <li>Encryption ensures only the intended parties see data. MPC hides inputs, but not what the output reveals, so it is combined with DP.</li>
        <li>Compliance is necessary but not sufficient. Regulations often lag the technology, so legal notes are shown next to technical controls.</li>
      </ul>
      <h2>Limitations</h2>
      <ul>
        <li>The rules simplify each decision; unusual flows need expert review. Suggested ε values are starting points for discussion, not standards.</li>
        <li>It does not replace legal advice, a DPIA, or security testing.</li>
        <li>It evaluates flows separately; data combined across flows (for example the same customers in several releases) needs a company-wide privacy budget.</li>
      </ul>
      <h2>Key references</h2>
      <ul class="small">
        <li>Dwork & Roth, <i>The Algorithmic Foundations of Differential Privacy</i>, 2014.</li>
        <li>Sweeney, "k-Anonymity: a model for protecting privacy", 2002; Machanavajjhala et al., "ℓ-Diversity", 2006.</li>
        <li>Narayanan & Shmatikov, "Robust De-anonymization of Large Sparse Datasets" (Netflix), 2008.</li>
        <li>Dinur & Nissim, "Revealing information while preserving privacy", 2003; Cohen & Nissim, "Linear Program Reconstruction in Practice", 2018.</li>
        <li>Abowd, "Staring-Down the Database Reconstruction Theorem" (U.S. Census Bureau), 2018.</li>
        <li>Erlingsson, Pihur, Korolova, "RAPPOR", 2014; Apple Differential Privacy Team, "Learning with Privacy at Scale", 2017.</li>
        <li>Abadi et al., "Deep Learning with Differential Privacy", 2016; Carlini et al., "The Secret Sharer", 2019.</li>
        <li>McMahan et al., "Communication-Efficient Learning of Deep Networks from Decentralized Data", 2017; Bonawitz et al., "Practical Secure Aggregation", 2017.</li>
        <li>Lapets et al., Boston Women's Workforce Council MPC deployment, 2018.</li>
        <li>GDPR (Regulation (EU) 2016/679); CCPA/CPRA (Cal. Civ. Code §1798.100 et seq.) and CCPA Regulations; COPPA (16 CFR Part 312, amended 2025); PCI DSS v4.0.1; PCI SSC Tokenization Product Security Guidelines; NIST SP 800-57, SP 800-38G.</li>
        <li>Course lectures 1-19, ORCS 4201, Prof. Rachel Cummings.</li>
      </ul></section>`;
  }

  /* ---------- events ---------- */
  function onClick(e) {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act, id = b.dataset.id;
    if (b.tagName === 'A') e.preventDefault();
    switch (act) {
      case 'step': state.step = Number(b.dataset.step); if (state.step === 3) activeFlow(); break;
      case 'case':
        if (state.flows.length && !confirm('Replace your current answers with the LumaMart case study?')) return;
        loadCaseStudy(); break;
      case 'reset':
        if (!confirm('Clear all answers and start over?')) return;
        state = freshState(); break;
      case 'add': {
        const name = ($('#newFlowName').value || '').trim();
        const f = newFlow(name || `Data flow ${state.flows.length + 1}`);
        state.flows.push(f); state.active = f.id; break;
      }
      case 'addtpl': {
        const k = $('#tplSel').value, t = S.templates[k];
        const f = newFlow(t.name, t.answers, t.summary);
        state.flows.push(f); state.active = f.id; break;
      }
      case 'dup': {
        const src = state.flows.find(f => f.id === id);
        const f = newFlow(src.name + ' (copy)', src.answers, src.summary);
        state.flows.splice(state.flows.indexOf(src) + 1, 0, f); break;
      }
      case 'del':
        if (!confirm('Delete this data flow?')) return;
        state.flows = state.flows.filter(f => f.id !== id);
        if (!state.flows.length && state.step > 2) state.step = 2;
        break;
      case 'edit': case 'qflow':
        state.active = id; state.step = 3;
        if (location.hash !== '#advisor') { location.hash = '#advisor'; }
        window.scrollTo(0, 0); break;
      case 'jump': { const el = document.getElementById('card-' + id); if (el) el.scrollIntoView({ behavior: 'smooth' }); return; }
      case 'scroll': { const el = document.getElementById(b.dataset.target); if (el) el.scrollIntoView({ behavior: 'smooth' }); return; }
      case 'print': window.print(); return;
      case 'expand': case 'collapse':
        document.querySelectorAll(`#card-${id} details.tech`).forEach(d => { d.open = act === 'expand'; }); return;
      case 'md': download('privacy-recommendations.md', toMarkdown(), 'text/markdown'); return;
      case 'export': download('privacy-advisor-answers.json', JSON.stringify({ company: state.company, flows: state.flows }, null, 2), 'application/json'); return;
      default: return;
    }
    save(); render();
    if (['step', 'case', 'add', 'addtpl'].includes(act)) window.scrollTo(0, 0);
  }

  function onChange(e) {
    const el = e.target;
    if (el.id === 'importFile' && el.files[0]) {
      el.files[0].text().then(txt => {
        try {
          const d = JSON.parse(txt);
          if (!d.company || !Array.isArray(d.flows)) throw new Error('missing company or flows');
          state = freshState();
          state.company = Object.assign(state.company, d.company);
          state.flows = d.flows.map(f => newFlow(f.name, f.answers, f.summary));
          state.step = 4; save(); render();
        } catch (err) { alert('Could not import this file: ' + err.message); }
      });
      return;
    }
    if (el.closest('.calc')) { updateCalc(el.closest('.calc')); return; }
    const q = el.dataset.q;
    if (!q) return;
    const target = el.dataset.scope === 'co' ? state.company : activeFlow().answers;
    if (el.type === 'checkbox') {
      const set = new Set(arr(target[q]));
      el.checked ? set.add(el.value) : set.delete(el.value);
      target[q] = [...set];
    } else if (el.type === 'radio') target[q] = el.value;
    else if (el.type === 'number') target[q] = Number(el.value);
    else target[q] = el.value;
    save();
    if (el.type === 'checkbox' || el.type === 'radio') {
      const y = window.scrollY; render(); window.scrollTo(0, y);
    }
  }

  function onInput(e) {
    const el = e.target;
    if (el.dataset.flowname) {
      const f = state.flows.find(f => f.id === el.dataset.flowname);
      if (f) { f.name = el.value; save(); }
      return;
    }
    if (el.closest('.calc')) { updateCalc(el.closest('.calc')); return; }
    if (el.dataset.q && (el.type === 'text' || el.type === 'number')) {
      const target = el.dataset.scope === 'co' ? state.company : activeFlow().answers;
      target[el.dataset.q] = el.type === 'number' ? Number(el.value) : el.value;
      save();
    }
  }

  // open every <details> while printing so nothing is hidden on paper
  let closedBeforePrint = [];
  window.addEventListener('beforeprint', () => {
    closedBeforePrint = [...document.querySelectorAll('details:not([open])')];
    closedBeforePrint.forEach(d => { d.open = true; });
  });
  window.addEventListener('afterprint', () => { closedBeforePrint.forEach(d => { d.open = false; }); });

  async function boot() {
    const main = $('#main');
    try {
      const [r, s] = await Promise.all([fetch('rules.json'), fetch('scenarios.json')]);
      if (!r.ok || !s.ok) throw new Error('HTTP ' + r.status + '/' + s.status);
      R = await r.json(); S = await s.json();
    } catch (err) {
      main.innerHTML = `<section class="panel"><h2>Could not load the rule files</h2>
        <p>The browser blocked loading <code>rules.json</code> (${esc(err.message)}). Opening <code>index.html</code> directly from disk does not allow this.</p>
        <p>Run a local server in the project folder and open the address it prints:</p>
        <pre>python3 -m http.server 8000\n# then open http://localhost:8000</pre>
        <p>or use the deployed GitHub Pages / Vercel link.</p></section>`;
      return;
    }
    D = makeDescriber(R);
    state = load() || freshState();
    // keep saved flows compatible if questions were added later
    state.flows.forEach(f => { f.answers = Object.assign(defaultsFor(R.flowQuestions), f.answers); });
    state.company = Object.assign(defaultsFor(R.companyQuestions), state.company);
    document.addEventListener('click', onClick);
    document.addEventListener('change', onChange);
    document.addEventListener('input', onInput);
    window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });
    render();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})(typeof window !== 'undefined' ? window : globalThis);
