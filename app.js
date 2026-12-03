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
      const env = 'Use envelope encryption: each table or file has its own data key, and those data keys are themselves encrypted by a master key, like individual keys kept in a locked key box. Losing one data key exposes one dataset; the master key never leaves the key service.';
      if (a._sensitive || a.budget === 'high')
        return 'Keep keys in a hardware security module (HSM: tamper-resistant hardware that never reveals the keys, FIPS 140-3 certified), via a cloud KMS or a dedicated device.\n' + env + '\nRotate the master key at least yearly; require two people to approve key-administration actions; use separate keys per data domain (payments, customer profiles, analytics).';
      return 'Use your cloud provider\'s key management service (KMS), which stores keys separately from the data and logs every use.\n' + env + '\nTurn on automatic yearly rotation; the people who administer keys should not be the people who query the data; use separate keys per environment and data domain.';
    },

    token_design(a) {
      if (a.expertise === 'expert' && a.budget === 'high')
        return 'You could run your own token service, but the default is still vault-based tokens from your PCI-compliant processor. Run your own (vault-based, or vaultless with format-preserving encryption FF1) only if you must route cards to several processors, and then the token service and its keys are fully in PCI scope.';
      return 'Vault-based tokens issued by your PCI DSS-compliant payment processor (the processor keeps the card in its vault). Do not run your own vault or vaultless (format-preserving encryption) scheme without specialist staff: that puts the token service and keys back into full PCI scope.';
    },

    pseudo_method(a) {
      const base = 'Replace direct identifiers with random IDs, or with HMAC-SHA256(secret key, ID): a keyed hash that turns each ID into a stable code which cannot be reversed or recomputed without your secret key. Keep the key in the KMS and the ID-to-person mapping in a separate service.\n';
      if (a._external || has(a, 'purpose', 'joint'))
        return base + 'Use a different key for each recipient, so two recipients cannot combine their datasets by matching your codes. Never send plain-hashed emails: anyone with a list of emails can hash them and match.';
      return base + 'Analytics and training tables contain only these codes.';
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
      let s = `k ≥ ${k}: every combination of the attributes listed above must match at least ${k} people, so each person hides in a crowd of ${k}. For example, "ZIP 100**, age 30–39, female" must describe at least ${k} customers.\n`;
      s += sens
        ? 'ℓ ≥ 3: each such crowd must also contain at least 3 different values of the sensitive attribute. Otherwise, if all 10 people in a crowd bought the same medication, being in the crowd reveals the purchase. (Stricter alternative: t-closeness with t ≤ 0.2, meaning each crowd\'s mix of sensitive values stays close to the overall mix.)'
        : 'Add ℓ-diversity (ℓ ≥ 2) for any sensitive column: each crowd must contain at least 2 different values, so being in the crowd does not reveal that value.';
      if (Number(a.n) < 10000) s += `\nWith only ${Number(a.n).toLocaleString('en-US')} customers, many rows will need to be removed to reach these crowd sizes; check whether what remains is still useful.`;
      return s + '\nNo value of k gives a measurable guarantee: the release still relies on the contract.';
    },

    eps_central(a) {
      const t = epsTier(a), e = t.pick;
      const err = Math.log(20) / e;
      const big = 1000, small = 20;
      return `Start at ε = ${e} per release (suggested range ${t.lo}–${t.hi}; ${t.tier}).\n` +
        `What ε means: ε is a privacy dial. A lower ε adds more random noise, so it is harder to learn anything about one customer, but the numbers are less precise. Think of blurring a photo of a crowd: you can still see how big the crowd is, but you can't recognize any face.\n` +
        `Example at ε = ${e}: if a category truly sold ${big.toLocaleString('en-US')} units this week, the published number will be within ±${fmt(err)} units of that 95% of the time, an error of about ${fmt(100 * err / big)}%. For a small merchant with ${small} sales, the same ±${fmt(err)} is an error of about ${fmt(100 * err / small)}%.\n` +
        `What it guarantees: adding or removing any one customer changes the probability of any published result by at most a factor of ${fmt(Math.exp(e))} (e^ε), so nobody can tell with confidence whether a particular customer is in the data. For reference, ε ≤ 1 is considered strong; most production systems use 1–10.\n` +
        `Technical detail: one customer changes a count by at most 1 (sensitivity Δf = 1), so the noise is drawn from a Laplace distribution with scale Δf/ε = ${fmt(1 / e)}; the 95% error bound is ln(20)·Δf/ε ≈ 3/ε.`;
    },

    delta(a) {
      const n = Math.max(1, Number(a.n) || 1);
      const d = Math.pow(10, Math.floor(Math.log10(1 / (10 * n))));
      return `Set δ ≤ ${sci(d)}, or use δ = 0: Laplace-based releases don't need δ at all.\n` +
        `What δ means: the small probability that the privacy guarantee fails outright. It must be far smaller than one in ${n.toLocaleString('en-US')} (one chance per customer). For example, with δ = 1/${n.toLocaleString('en-US')} a system could publish one randomly chosen customer's full record and still technically count as differentially private.\n` +
        `Rule of thumb: δ well below 1 / (10 × number of customers).`;
    },

    mechanism(a) {
      const out = ['Counts and histograms (e.g. orders per category per week): add Laplace noise to each count. If each customer is counted in only one bucket, one customer can change any count by at most 1, however many buckets there are (Δf = 1). If a customer can appear in up to c buckets, cap it at c and scale the noise by c.'];
      if (has(a, 'data', 'purchase')) out.push('Sums such as revenue: a single big spender could move the total a lot, so cap each customer\'s contribution first (e.g. at the 99th percentile of spend, say $2,000) and scale the noise to that cap. Without a cap, one customer\'s influence is unlimited and no amount of noise is enough. Averages: noisy total ÷ noisy count.');
      out.push('Top-sellers lists (best-selling categories or products): use the Exponential mechanism or "report noisy max", which works like a noisy vote: it usually picks the true leaders but may swap items whose counts are very close.');
      if (has(a, 'recipients', 'merchants')) out.push("Merchant dashboards: compute each merchant's numbers from its own customers only, and give each dashboard its own budget. A customer who buys from several merchants appears in several dashboards, so limit how many merchants one customer can count toward in each period.");
      return out.join('\n');
    },

    budget(a) {
      const t = epsTier(a);
      const intro = 'Treat ε like money in a budget: every release spends some, and the spending adds up for customers who appear in more than one release.\n';
      if (a.queries === 'one_time')
        return intro + `One release: spend the whole budget once. If the release contains several tables about the same customers, split ε between them (e.g. 4 tables at ε/4 each), because privacy loss adds up across tables.`;
      if (a.queries === 'periodic') {
        const year = 52 * t.pick, cap = Math.max(t.hi * 2, 4);
        return intro +
          `Example: weekly releases at ε = ${t.pick} each add up to ε = ${fmt(year)} per year for a customer who appears every week, far more than any single release suggests.\n` +
          `Set a yearly cap first (e.g. ε ≈ ${fmt(cap)} per year) and divide it: weekly releases would get ε ≈ ${fmt(cap / 52)} each, which is very noisy, so releasing monthly (ε ≈ ${fmt(cap / 12)} each) is often the better trade-off.\n` +
          `This tension is the real privacy–accuracy decision, so a privacy-budget owner or committee should make it explicitly. A fresh budget every period ("reset") is sound only when each period covers different customers or events. Otherwise resets hide a growing total, so document the yearly per-customer total.`;
      }
      return intro +
        `Interactive queries: treat ε like a prepaid card. Set a yearly total (e.g. ε ≈ ${fmt(t.hi * 2)}), deduct every query automatically with a privacy accountant, and stop answering when it runs out. Allocate the budget across teams by business value.\n` +
        `Often better: spend the budget once to create a DP synthetic dataset or a fixed set of DP tables. Analysts can then query those freely at no extra cost, because anything computed from a DP output is still DP.`;
    },

    eps_local(a) {
      return 'ε ≈ 1–4 per customer per reporting period.\n' +
        'How it works, by analogy: before answering a yes/no question such as "did you search for X?", each device flips a coin. On heads it answers truthfully; on tails it flips again and answers yes or no at random. Any single answer is deniable, but across many devices the true rate can be recovered.\n' +
        'This two-coin scheme gives ε = ln 3 ≈ 1.1: a "yes" is at most 3 times more likely from a customer whose true answer is yes than from one whose true answer is no.\n' +
        'Limit how often each device reports (Apple and Google cap reports per day), because every report spends privacy budget.';
    },

    local_n_check(a) {
      const n = Math.max(1, Number(a.n) || 1);
      const eps = Math.log(3);
      const p = Math.exp(eps) / (1 + Math.exp(eps));
      const se = Math.sqrt(p * (1 - p)) / ((2 * p - 1) * Math.sqrt(n));
      const msg = `With ${n.toLocaleString('en-US')} reports at ε = ln 3, an estimated share (e.g. "the percentage of customers who searched for X") is accurate to about ±${fmt(100 * se)} percentage points (one standard error ≈ 0.87/√n).`;
      return n < 100000
        ? msg + ' That is a small population for local DP: only very common answers will be visible. Consider central DP (if customers trust you with the data) or secure aggregation instead.'
        : msg + ' This population is large enough to estimate how common popular answers are.';
    },

    eps_ml(a) {
      const strict = a._external || a._sensitive;
      return (strict ? 'ε ≈ 1–3' : 'ε ≈ 3–8') + ' for the whole training run, with δ ≤ 1/(10 × number of customers).\n' +
        'What this means: the guarantee covers each customer\'s entire history. The trained model would look almost the same whether or not that customer\'s data was included, so it cannot reveal their individual purchases.\n' +
        'Each retraining on the same customers spends budget again, so track the total across retrainings. Expect some accuracy loss, mostly on rare items and small customer groups.';
    },

    mpc_threat(a) {
      const adv = has(a, 'recipients', 'advertisers');
      return (adv
        ? 'The other party is an advertiser with a commercial incentive to learn about your customers, so use protocols that stay secure even if a party actively cheats ("malicious security"), or at least PSI-cardinality with malicious security.\n'
        : '"Honest-but-curious" security (parties follow the protocol but may try to learn from what they see) is acceptable if the partner is contract-bound and runs audited code; otherwise require security against parties that actively cheat ("malicious security").\n') +
        'Agree on the exact computation in advance (e.g. weekly conversion counts per campaign), use a neutral third compute party where possible, and remember that MPC protects the inputs, not what the output reveals.';
    },

    fl_config(a) {
      return 'Each training round, sample a few hundred to a few thousand devices.\n' +
        'Use secure aggregation, which works like a sealed ballot box: the server learns only the combined update, never any single device\'s update.\n' +
        'Cap the size of each device\'s update (clip to a norm C around the typical update size) so no single customer can steer the model, then add random noise to the combined update (noise multiplier about 1). This is DP-FedAvg.\n' +
        'Track the total privacy loss over the whole training (aim for single-digit ε per customer), and screen for abnormally large or unusual updates to stop malicious devices poisoning the model.';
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

  const STORE = 'privacy-advisor-state-v2';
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
    return { screen: 'home', sec: 0, active: null, companyDone: false, company: defaultsFor(R.companyQuestions), flows: [] };
  }
  function newFlow(name, answers, summary, tpl) {
    return { id: uid(), name: name || 'My data flow', summary: summary || '', tpl: tpl || null,
      answers: Object.assign(defaultsFor(R.flowQuestions), JSON.parse(JSON.stringify(answers || {}))) };
  }
  function loadCaseStudy() {
    const cs = S.caseStudy;
    state = freshState();
    state.company = Object.assign(defaultsFor(R.companyQuestions), JSON.parse(JSON.stringify(cs.company)));
    state.companyDone = true;
    state.flows = cs.flows.map(k => newFlow(S.templates[k].name, S.templates[k].answers, S.templates[k].summary, k));
    state.active = state.flows[0].id;
    state.screen = 'overview';
    save();
  }
  function activeFlow() {
    let f = state.flows.find(f => f.id === state.active);
    if (!f && state.flows.length) { f = state.flows[0]; state.active = f.id; }
    return f;
  }

  /* ---------- routing ---------- */
  const VIEWS = ['advisor', 'technologies', 'rules', 'flowchart', 'about'];
  function currentView() { const h = location.hash.replace('#', ''); return VIEWS.includes(h) ? h : 'advisor'; }
  function render() {
    const v = currentView();
    closeDetail();
    document.querySelectorAll('.nav a').forEach(a => a.classList.toggle('active', a.getAttribute('href') === '#' + v));
    const main = $('#main');
    if (v === 'advisor') main.innerHTML = viewAdvisor();
    if (v === 'technologies') main.innerHTML = viewTechnologies();
    if (v === 'rules') main.innerHTML = viewRules();
    if (v === 'flowchart') { main.innerHTML = viewFlowchart(); renderMermaid(); }
    if (v === 'about') main.innerHTML = stripLec(viewAbout());
    if (v === 'advisor' && state.screen === 'result') initCalculators();
  }

  function viewAdvisor() {
    if (!activeFlow() && ['q', 'result'].includes(state.screen)) state.screen = 'home';
    if (state.screen === 'overview' && state.flows.length === 0) state.screen = 'home';
    switch (state.screen) {
      case 'company': return screenCompany();
      case 'pick': return screenPick();
      case 'q': return screenQuestions();
      case 'result': return screenResult();
      case 'overview': return screenOverview();
      default: return screenHome();
    }
  }

  /* ---------- screen: home ---------- */
  function screenHome() {
    const saved = state.flows.length ? `<section class="panel">
        <h2>Your data flows</h2>
        <ul class="saved">${state.flows.map(f => `<li>
          <span class="saved-name">${esc(f.name)}</span>
          <span class="saved-act">
            <button class="btn small" data-act="view" data-id="${f.id}">View plan</button>
            <button class="btn small ghost" data-act="edit" data-id="${f.id}">Edit answers</button>
            <button class="link danger" data-act="del" data-id="${f.id}">Remove</button>
          </span></li>`).join('')}</ul>
        <div class="row-gap">
          <button class="btn" data-act="addflow">+ Check another data flow</button>
          ${state.flows.length > 1 ? '<button class="btn ghost" data-act="overview">Compare all flows</button>' : ''}
          <button class="link" data-act="reset">Start over</button>
        </div></section>` : '';
    return `<section class="hero">
        <div class="hero-kicker"><span></span> A practical guide to privacy</div>
        <h1>Better privacy starts with <em>better decisions.</em></h1>
        <p class="lead">Answer a few questions about one way your company uses customer data. You get a short, prioritized privacy plan, with the reasons for each step and how to implement it.</p>
        <div class="hero-actions">
          <button class="btn primary big" data-act="start">${state.flows.length ? 'Check a new data flow' : 'Start your assessment'}</button>
          <button class="btn big" data-act="case">See an example (LumaMart)</button>
        </div>
        <ol class="how">
          <li><span class="how-n">1</span><b>Your company</b><span>3 quick questions: where your customers are.</span></li>
          <li><span class="how-n">2</span><b>One data flow</b><span>Pick a common case (payments, dashboards, ads…) and check 5 short pages of answers.</span></li>
          <li><span class="how-n">3</span><b>Your privacy plan</b><span>What to do, why, and how, in three layers: legal basics, protecting the data, protecting what leaves the company.</span></li>
        </ol>
      </section>${saved}`;
  }

  /* ---------- screen: company ---------- */
  function questionHTML(q, val, scope) {
    const name = `${scope}:${q.id}`;
    let input;
    if (q.type === 'text' || q.type === 'number') {
      input = `<input class="input" type="${q.type}" ${q.min !== undefined ? `min="${q.min}"` : ''} data-q="${q.id}" data-scope="${scope}" aria-labelledby="label-${esc(name)}" value="${esc(val)}" placeholder="${q.type === 'number' ? 'e.g. 100000' : 'Optional'}">`;
    } else {
      const multi = q.type === 'multi';
      input = `<div class="chips" role="${multi ? 'group' : 'radiogroup'}" aria-labelledby="label-${esc(name)}">${q.options.map(o => {
        const on = multi ? arr(val).includes(o.v) : val === o.v;
        return `<label class="chip ${on ? 'on' : ''}">
          <input type="${multi ? 'checkbox' : 'radio'}" name="${esc(name)}" data-q="${q.id}" data-scope="${scope}" value="${esc(o.v)}" ${on ? 'checked' : ''}>
          <span class="chip-l">${esc(o.l)}</span>${o.hint ? `<span class="chip-h">${esc(o.hint)}</span>` : ''}
        </label>`;
      }).join('')}</div>`;
    }
    return `<div class="q">
      <div class="q-label" id="label-${esc(name)}">${esc(q.label)}${q.type === 'multi' ? ' <span class="muted">(choose all that apply)</span>' : ''}</div>
      ${input}
      ${q.help ? `<details class="help"><summary>Why we ask</summary><p>${esc(q.help)}</p></details>` : ''}
    </div>`;
  }

  function screenCompany() {
    const a = Object.assign({}, state.company);
    const qs = R.companyQuestions.filter(q => !q.showIf || test(q.showIf, a));
    return `<section class="panel narrow">
      <div class="eyebrow">Step 1 of 3</div>
      <h1>About your company</h1>
      <p class="muted">Asked once. This decides which privacy laws apply.</p>
      ${qs.map(q => questionHTML(q, state.company[q.id], 'co')).join('')}
      <div class="nav-row"><button class="btn ghost" data-act="home">← Back</button>
        <button class="btn primary" data-act="company-next" ${arr(state.company.co_jur).length ? '' : 'disabled'}>Next →</button></div>
    </section>`;
  }

  /* ---------- screen: pick a flow ---------- */
  function screenPick() {
    const jur = arr(state.company.co_jur).map(v => D.opt('co_jur', v).replace(/ \(.*\)/, '')).join(', ');
    const tiles = Object.entries(S.templates).map(([k, t]) => `
      <button class="tile" data-act="pick" data-key="${k}"><b>${esc(t.name)}</b><span>${esc(t.summary)}</span></button>`).join('');
    return `<section class="panel">
      <div class="eyebrow">Step 2 of 3</div>
      <h1>Which data flow do you want to check?</h1>
      <p class="muted">A data flow is one way customer data is collected, used or shared, for one purpose. Each flow needs different protection, so you check them one at a time. Picking a common case pre-fills the answers; you can change them on the next pages.</p>
      <p class="small">Company: ${esc(jur || '—')} · <button class="link" data-act="company">edit</button></p>
      <div class="tiles">${tiles}
        <div class="tile blank"><b>Something else</b><span>Start with empty answers.</span>
          <div class="inline"><input id="blankName" class="input" placeholder="Name, e.g. Email marketing"><button class="btn small primary" data-act="pick-blank">Start</button></div>
        </div>
      </div>
      <div class="nav-row"><button class="btn ghost" data-act="${state.flows.length ? 'home' : 'company'}">← Back</button><span></span></div>
    </section>`;
  }

  /* ---------- screen: questions (one section per page) ---------- */
  const SECS = ['A', 'B', 'C', 'D', 'E'];
  const REQUIRED = { A: 'data', B: 'purpose', C: 'recipients' };
  const sectionOk = (f, sid) => !REQUIRED[sid] || arr(f.answers[REQUIRED[sid]]).length > 0;
  const flowComplete = f => SECS.every(s => sectionOk(f, s));

  function screenQuestions() {
    const f = activeFlow();
    const sid = SECS[state.sec] || 'A';
    const a = derive(R, state.company, f.answers);
    const qs = R.flowQuestions.filter(q => q.section === sid && (!q.showIf || test(q.showIf, a)));
    const ok = sectionOk(f, sid);
    const last = state.sec === SECS.length - 1;
    const progress = SECS.map((s, i) => `<button class="seg ${i === state.sec ? 'on' : ''} ${i < state.sec ? 'done' : ''}" data-act="sec" data-sec="${i}" ${i === state.sec ? 'aria-current="step"' : ''}>
      <span class="seg-bar"></span><span class="seg-l">${s} · ${esc(R.sections[s])}</span></button>`).join('');
    return `<section class="panel narrow">
      <div class="eyebrow">Step 3 of 3 · Page ${state.sec + 1} of 5</div>
      <div class="flow-title"><input class="input title-input" data-flowname="${f.id}" value="${esc(f.name)}" aria-label="Data flow name"></div>
      <div class="progress">${progress}</div>
      ${f.tpl && state.sec === 0 && flowComplete(f) ? `<div class="note skip-note"><span>We pre-filled answers for this example. Look them over, or go straight to your plan and come back to adjust later.</span>
        <button class="btn primary" data-act="to-result">These answers look right → See my plan</button></div>` : ''}
      <h2 class="sec-h"><span class="sec-letter">${sid}</span>${esc(R.sections[sid])}</h2>
      ${qs.map(q => questionHTML(q, f.answers[q.id], 'flow')).join('')}
      <div class="nav-row">
        <button class="btn ghost" data-act="prev">← Back</button>
        <span class="row-gap">${ok ? '' : '<span class="hint">Choose at least one option above</span>'}
        ${!last && flowComplete(f) && state.sec > 0 ? '<button class="link" data-act="to-result">Skip to my plan</button>' : ''}
        <button class="btn primary" data-act="next" ${ok ? '' : 'disabled'}>${last ? 'See my privacy plan →' : 'Next →'}</button></span>
      </div>
    </section>`;
  }

  /* ---------- screen: result ---------- */
  function computeAll() {
    return state.flows.map(f => ({ flow: f, res: flowComplete(f) ? run(R, state.company, f.answers) : null }));
  }

  const LAYER_TITLE = { 1: 'Legal basics', 2: 'Protect the data you hold', 3: 'Protect what leaves the company' };

  // one paragraph per line; a short lead-in such as "What ε means:" is shown in bold
  function paramHTML(v) {
    return String(v).split('\n').map(line => {
      const m = line.match(/^([^:.]{2,40}):\s(.*)$/);
      return `<p>${m ? `<b>${esc(m[1])}:</b> ${esc(m[2])}` : esc(line)}</p>`;
    }).join('');
  }

  function techBody(r, flowId, withCalc = true) {
    const t = R.technologies[r.id];
    const isDP = withCalc && ['dp_central', 'dp_synth'].includes(r.id);
    return `<div class="tech-body">
        <div class="why-box"><div class="h4">Why this is in your plan</div><ul>${r.reasons.map(x => `<li>${esc(x.because)}
          ${x.facts.length ? `<div class="facts">Because you answered: ${x.facts.map(f => `<span class="fact">${esc(f)}</span>`).join(' ')}</div>` : ''}
          <span class="rule-id" title="${esc(x.source || '')}">${esc(x.rule)}</span></li>`).join('')}</ul></div>
        ${r.cautions.length ? `<div class="caution"><b>Caution.</b> ${r.cautions.map(esc).join(' ')}</div>` : ''}
        <div class="two">
          <div><div class="h4">How it works</div><p>${esc(t.how)}</p><p class="example"><b>Example.</b> ${esc(t.example)}</p></div>
          <div><div class="h4">How to implement it</div>
            ${r.params.length ? `<dl class="params">${r.params.map(p => `<dt>${esc(p.key)}</dt><dd>${paramHTML(p.value)}</dd>`).join('')}</dl>` : ''}
            <ol class="steps">${t.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>
          </div>
        </div>
        ${isDP ? calculatorHTML(flowId + '-' + r.id) : ''}
        <div class="two small">
          <div><div class="h4 ok">Protects against</div><ul>${t.protects.map(s => `<li>${esc(s)}</li>`).join('')}</ul></div>
          <div><div class="h4 no">Does not protect against</div><ul>${t.notProtects.map(s => `<li>${esc(s)}</li>`).join('')}</ul></div>
        </div>
        ${t.sources.length ? `<div class="sources">Sources: ${t.sources.map(esc).join('; ')}</div>` : ''}
      </div>`;
  }

  // the reason most specific to this flow: one triggered by the user's answers, if any
  function keyReason(r) { return r.reasons.find(x => x.facts.length) || r.reasons[0]; }
  const firstLine = v => String(v).split('\n')[0];

  function itemHTML(r, flowId) {
    const t = R.technologies[r.id];
    const why = keyReason(r);
    const p = r.params[0];
    const todo = p ? `<b>${esc(p.key)}:</b> ${esc(firstLine(p.value))}` : esc(t.steps[0]);
    return `<details class="item">
      <summary>
        <span class="dot ${r.priority}"></span>
        <span class="item-main"><span class="item-top"><b>${esc(t.name)}</b><span class="badge ${r.priority}">${PRI_LABEL[r.priority]}</span><span class="cat">${esc(t.category)}</span></span>
          <span class="item-action">${esc(t.action || '')}</span></span>
        <span class="more">Why &amp; how</span>
      </summary>
      <div class="brief">
        <div class="brief-row"><span class="brief-k">Why for you</span><span>${esc(why.because)}
          ${why.facts.length ? `<span class="brief-facts">${why.facts.map(f => `<span class="fact">${esc(f)}</span>`).join(' ')}</span>` : ''}</span></div>
        <div class="brief-row"><span class="brief-k">Start with</span><span>${todo}</span></div>
        <button class="btn shiny" data-act="detail" data-flow="${flowId}" data-tech="${r.id}">✨ See full details</button>
      </div>
      <div class="print-full">${techBody(r, flowId, false)}</div></details>`;
  }


  /* ---------- details pop-up ---------- */
  let lastFocus = null;
  function openModal(headHTML, bodyHTML) {
    closeDetail();
    lastFocus = document.activeElement;
    const wrap = document.createElement('div');
    wrap.className = 'modal-back';
    wrap.id = 'detailModal';
    wrap.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
        <div class="modal-h"><div>${headHTML}</div>
          <button class="modal-x" data-act="close-detail" aria-label="Close">×</button></div>
        <div class="modal-body">${bodyHTML}</div>
      </div>`;
    document.body.appendChild(wrap);
    document.body.classList.add('modal-open');
    wrap.querySelectorAll('.calc').forEach(updateCalc);
    $('.modal-x', wrap).focus();
  }
  function openDetail(flowId, techId) {
    const f = state.flows.find(x => x.id === flowId);
    const r = f && run(R, state.company, f.answers).list.find(x => x.id === techId);
    if (!r) return;
    const t = R.technologies[techId];
    openModal(`<div class="item-top"><span class="badge ${r.priority}">${PRI_LABEL[r.priority]}</span><span class="cat">${esc(t.category)} · ${esc(R.layers[t.layer].short)}</span></div>
      <h2 id="modalTitle">${esc(t.name)}</h2><p class="muted">${esc(t.action || '')}</p>`, techBody(r, flowId));
  }
  function openWhyNot(flowId, idx) {
    const f = state.flows.find(x => x.id === flowId);
    const v = f && run(R, state.company, f.answers).avoid[idx];
    if (!v) return;
    openModal(`<div class="item-top"><span class="badge avoid">Not recommended</span></div><h2 id="modalTitle">Why not ${esc(avoidName(v))}?</h2>`,
      `<div class="tech-body">${v.why.map(w => `<p>${esc(w)}</p>`).join('')}</div>`);
  }
  function closeDetail() {
    const m = document.getElementById('detailModal');
    if (!m) return;
    m.remove();
    document.body.classList.remove('modal-open');
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeDetail(); });

  function flowSwitcher(current) {
    if (state.flows.length < 2) return '';
    return `<div class="switcher no-print"><span class="muted small">Your flows:</span>
      ${state.flows.map(f => `<button class="tab ${current === f.id ? 'on' : ''}" data-act="view" data-id="${f.id}">${esc(f.name)}</button>`).join('')}
      <button class="tab ${current === 'overview' ? 'on' : ''}" data-act="overview">Compare all</button></div>`;
  }

  const avoidName = v => v.label || (R.technologies[v.id] && R.technologies[v.id].name) || v.id;

  // tabbed "More about this plan" box (all panes are shown when printing)
  function moreBox(tabs) {
    tabs = tabs.filter(t => t.items.length);
    if (!tabs.length) return '';
    return `<section class="more-box">
      <div class="h4">More about this plan</div>
      <div class="tabs-row no-print" role="tablist">${tabs.map((t, i) => `<button class="ptab ${i ? '' : 'on'}" role="tab" aria-selected="${!i}" data-act="pane" data-pane="${t.id}">${t.title}${t.id === 'answers' ? '' : ` <span class="count">${t.items.length}</span>`}</button>`).join('')}</div>
      ${tabs.map((t, i) => `<div class="pane ${i ? '' : 'on'}" data-pane="${t.id}" role="tabpanel"><div class="pane-print-h">${t.title}</div>
        ${t.intro ? `<p class="muted small">${t.intro}</p>` : ''}<ul>${t.items.join('')}</ul>${t.after || ''}</div>`).join('')}
    </section>`;
  }

  function planHTML(f, res) {
    const nReq = res.list.filter(r => r.priority === 'required').length;
    const layers = [1, 2, 3].map(L => {
      const items = res.list.filter(r => R.technologies[r.id].layer === L);
      return `<div class="plan-layer L${L}">
        <div class="plan-h"><span class="plan-n">${L}</span><div><b>${LAYER_TITLE[L]}</b><span>${esc(R.layers[L].desc)}</span></div></div>
        ${items.length ? items.map(r => itemHTML(r, f.id)).join('') : '<p class="muted pad">Nothing extra needed here for this flow.</p>'}
      </div>`;
    }).join('');
    const avoid = res.avoid.map((v, i) => `<div class="avoid-line"><span class="avoid-i" aria-hidden="true">⚠</span>
        <span>Don't rely on <b>${esc(avoidName(v))}</b> for this flow.<span class="avoid-why-print"> ${v.why.map(esc).join(' ')}</span></span>
        <button class="link" data-act="why-not" data-flow="${f.id}" data-idx="${i}">Why not?</button></div>`).join('');
    const risks = res.notes.risk.length ? `<div class="box note-risk"><div class="h4">Decide this first</div><ul>${res.notes.risk.map(n => `<li>${esc(n.text)}</li>`).join('')}</ul></div>` : '';
    const a = res.answers;
    const answersList = R.flowQuestions.filter(q => a[q.id] !== undefined).map(q =>
      `<li><span class="muted">${esc(SHORT[q.id])}:</span> ${esc(arr(a[q.id]).map(v => q.options ? D.opt(q.id, v) : Number(v).toLocaleString('en-US')).join(', ') || '—')}</li>`);
    return `<div class="plan-summary">
        <div class="big-num">${res.list.length}</div>
        <div><b>steps in your plan</b><span class="muted">${nReq} essential · ${res.list.length - nReq} recommended or optional. Click any step for a short summary; <i>See full details</i> shows the reasons, implementation guidance and limitations.</span></div>
      </div>
      <details class="reading-guide"><summary>How to read this plan</summary><p><strong>Essential</strong> identifies a baseline selected by the tool; <strong>Recommended</strong> means a strong fit for this flow; <strong>Consider</strong> identifies an option to evaluate. These labels are decision-support priorities, not a legal determination. Check the assumptions and involve your privacy and security teams before implementation.</p><a href="#technologies">Explore the technology guide</a> · <a href="#rules">Inspect the decision rules</a></details>
      ${risks}
      ${layers}
      ${avoid}
      ${moreBox([
        { id: 'legal', title: 'Legal notes', items: res.notes.legal.map(n => `<li>${esc(n.text)}</li>`) },
        { id: 'social', title: 'Trust & fairness', items: res.notes.social.map(n => `<li>${esc(n.text)}</li>`) },
        { id: 'gaps', title: 'Not covered', intro: 'Even with every step in place, these risks remain:', items: res.residual.map(r => `<li>${esc(r.text)} <span class="muted">(${esc(R.technologies[r.tech].name)})</span></li>`) },
        { id: 'answers', title: 'Your answers', items: answersList, after: `<p class="fired">Rules applied: ${res.fired.join(', ')}</p>` }
      ])}`;
  }

  function screenResult() {
    const f = activeFlow();
    if (!flowComplete(f)) {
      return `<section class="panel narrow"><h1>${esc(f.name)}</h1><p class="warn">Some answers are missing (data, purpose or recipients).</p>
        <button class="btn primary" data-act="edit" data-id="${f.id}">Finish the questions</button></section>`;
    }
    const res = run(R, state.company, f.answers);
    return `${flowSwitcher(f.id)}
      <section class="panel result" id="card-${f.id}">
        <div class="card-h"><div>
            <div class="eyebrow">Your privacy plan${state.company.co_name ? ' · ' + esc(state.company.co_name) : ''}</div>
            <h1>${esc(f.name)}</h1>${f.summary ? `<p class="muted">${esc(f.summary)}</p>` : ''}</div>
          <div class="actions no-print">
            <button class="btn small" data-act="edit" data-id="${f.id}">Edit answers</button>
            <button class="btn small" data-act="print">Print / PDF</button>
          </div></div>
        ${planHTML(f, res)}
      </section>
      <div class="next-box no-print">
        <button class="btn primary" data-act="addflow">+ Check another data flow</button>
        ${state.flows.length > 1 ? '<button class="btn" data-act="overview">Compare all flows</button>' : ''}
        <button class="btn ghost" data-act="md">Download report (.md)</button>
        <button class="btn ghost" data-act="home">Home</button>
      </div>
      <p class="disclaimer">Recommendations are starting points based on privacy research, regulations and industry practice. Not legal advice.</p>`;
  }

  /* ---------- screen: overview of all flows ---------- */
  function screenOverview() {
    const all = computeAll();
    const co = state.company;
    return `${flowSwitcher('overview')}
      <section class="panel">
        <div class="card-h"><div><div class="eyebrow">All data flows${co.co_name ? ' · ' + esc(co.co_name) : ''}</div>
          <h1>Which protections does each flow need?</h1>
          <p class="muted">Customers in: ${arr(co.co_jur).map(v => esc(D.opt('co_jur', v))).join(', ') || '—'}. Click a flow to see its plan.</p></div>
          <div class="actions no-print">
            <button class="btn small" data-act="md">Download full report (.md)</button>
            <button class="btn small ghost" data-act="export">Export answers</button>
            <label class="btn small ghost">Import<input type="file" accept="application/json" id="importFile" hidden></label>
          </div></div>
        ${matrixHTML(all)}
        <div class="flow-cards">${all.map((x, i) => {
          const n = x.res ? x.res.list.length : 0;
          const l3 = x.res ? x.res.list.filter(r => R.technologies[r.id].layer === 3).map(r => R.technologies[r.id].name) : [];
          return `<button class="tile" data-act="view" data-id="${x.flow.id}"><b>${i + 1}. ${esc(x.flow.name)}</b>
            <span>${x.res ? `${n} steps · key output protection: ${esc(l3.join(', ') || 'none needed (Layers 1-2 suffice)')}` : 'Answers incomplete'}</span></button>`;
        }).join('')}</div>
      </section>
      <div class="next-box no-print"><button class="btn primary" data-act="addflow">+ Check another data flow</button><button class="btn ghost" data-act="home">Home</button></div>`;
  }

  /* ---------- result helpers ---------- */
  const PRI_ICON = { required: '●', recommended: '◐', consider: '○' };

  function matrixHTML(all) {
    const used = new Set();
    all.forEach(x => x.res && x.res.list.forEach(r => used.add(r.id)));
    all.forEach(x => x.res && x.res.avoid.forEach(v => { if (R.technologies[v.id]) used.add(v.id); }));
    const techs = Object.keys(R.technologies).filter(t => used.has(t))
      .sort((x, y) => R.technologies[x].layer - R.technologies[y].layer);
    const head = techs.map(t => `<th class="rot"><div><span>${esc(R.technologies[t].name.replace(/ℓ/g, 'l'))}</span></div></th>`).join('');
    const rows = all.map((x, i) => {
      const cells = techs.map(t => {
        if (!x.res) return '<td></td>';
        const r = x.res.recs[t];
        if (r) return `<td class="cell ${r.priority}" title="${esc(PRI_LABEL[r.priority])}">${PRI_ICON[r.priority]}</td>`;
        if (x.res.avoid.some(v => v.id === t)) return `<td class="cell avoid" title="Not recommended">✕</td>`;
        return '<td></td>';
      }).join('');
      return `<tr><th class="rowh"><a href="#advisor" data-act="view" data-id="${x.flow.id}">${i + 1}. ${esc(x.flow.name)}</a></th>${cells}</tr>`;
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


  function calculatorHTML(id) {
    const f = state.flows.find(x => id.startsWith(x.id));
    const a = derive(R, state.company, f.answers);
    const t = epsTier(a);
    const rel = releasesPerYear(a);
    return `<div class="calc no-print-controls" data-calc="${id}" data-eps="${t.pick}" data-rel="${rel || 0}">
      <div class="h4">Privacy–accuracy calculator</div><p class="calc-intro">Move the slider to see how the privacy setting ε changes the accuracy of published counts. Lower ε = stronger privacy, more noise.</p>
      <div class="calc-grid">
        <label>Privacy setting ε (per release) <input type="range" min="-2" max="1" step="0.01" value="${Math.log10(t.pick)}" data-role="eps"> <b data-role="epsv"></b></label>
        <label>Smallest group you report (e.g. a small merchant's weekly sales) <input type="number" min="1" value="50" data-role="group" class="input tiny"></label>
        <label>Most one customer can add to a count (Δf) <input type="number" min="1" value="1" data-role="sens" class="input tiny"></label>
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
    const lo = v => fmt(Math.max(0, v));
    $('[data-role=out]', el).innerHTML = `
      <p class="calc-say"><b>In plain terms:</b> at ε = ${fmt(eps)}, a true count of 1,000 is published as roughly ${lo(1000 - e95)}–${fmt(1000 + e95)}, and a group of ${g.toLocaleString('en-US')} as roughly ${lo(g - e95)}–${fmt(g + e95)} (95% of the time).
        ${e95 / g > 0.1 ? 'Groups this small are too noisy to report on their own: merge them, use a longer time window, or raise ε for these numbers.' : 'Groups this size stay reasonably accurate.'}</p>
      <div class="stat"><span>Typical noise size (Δf/ε)</span><b>${fmt(b)}</b></div>
      <div class="stat"><span>95% of published counts are within</span><b>±${fmt(e95)}</b></div>
      <div class="stat"><span>Error for a group of ${g.toLocaleString('en-US')}</span><b class="${e95 / g > 0.1 ? 'bad' : 'good'}">±${fmt(100 * e95 / g)}%</b></div>
      <div class="stat"><span>Smallest group that stays within ±10%</span><b>${fmt(minGroup)}</b></div>
      <div class="stat"><span>Most any one customer can change the odds of a result (e^ε)</span><b>×${fmt(Math.exp(eps))}</b></div>
      ${rel > 1 ? `<div class="stat"><span>Yearly total ε over ${rel} releases (same customers each time)</span><b>${fmt(eps * rel)}</b></div>` : ''}`;
  }
  function initCalculators() { document.querySelectorAll('.calc').forEach(updateCalc); }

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
          r.params.forEach(p => L.push(`  - ${p.key}: ${String(p.value).replace(/\n/g, '\n    ')}`));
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
  const GUIDE_INTRO = {
    'Law & policy': 'Governance defines the purposes, responsibilities and rights surrounding a flow. These controls work alongside technical safeguards and depend on the applicable jurisdiction and facts.',
    'Cryptography': 'Cryptographic techniques control what parties can see or compute. Their guarantees depend on the protocol, implementation, keys and trust assumptions.',
    'Cryptography & security': 'Access controls limit who can use data; audit logs help investigate use. Neither makes authorized access harmless.',
    'Anonymization': 'Removing names alone does not prevent linkage using other attributes. Generalization and related techniques reduce some disclosure risks, but the protection depends on the data and recipient.',
    'Differential privacy': 'Differential privacy bounds how much an output distribution can change when one person’s data changes. Privacy parameters and cumulative releases matter, as does the accuracy cost of added noise.',
    'Additional technology': 'Tokenization replaces sensitive values with substitutes, while federated learning moves model updates rather than raw training data. Neither is automatically anonymous.'
  };

  function viewTechnologies() {
    const cats = {};
    Object.entries(R.technologies).forEach(([id, t]) => { (cats[t.category] = cats[t.category] || []).push([id, t]); });
    return `<section class="panel guide-intro"><div class="eyebrow">Supporting documentation</div><h1>Understand your privacy plan</h1>
      <p class="lead">This guide covers the main families of privacy technology (anonymization, differential privacy, cryptography, and legal and policy controls), plus <b>tokenization</b> and <b>federated learning</b>. Each family contains several techniques with their own implementation choices.</p>
      <div class="guide-steps"><div><b>1. Describe the flow</b><span>Identify what data you use, why, and who receives it.</span></div><div><b>2. Review the plan</b><span>Rules match your answers to safeguards and explain the trade-offs.</span></div><div><b>3. Make a decision</b><span>Check implementation details, residual risks and obligations with your team.</span></div></div>
      <div class="reading-guide"><b>Why recommendations differ</b><p>A payment flow may need tokenization to reduce exposure of card numbers, while a shared aggregate dashboard may need differential privacy to limit what statistics reveal. A control protects a particular stage of the flow; combining controls is often necessary.</p><p>For example, encryption protects data in transit or storage, but a person authorized to decrypt it can still see it. Differential privacy instead limits the influence of one person on a statistical release; it does not secure the underlying database.</p></div>
      <details class="technical-primer"><summary>Technical background: what a privacy guarantee means</summary><div><p>For differential privacy, compare two neighboring datasets that differ in one person's contribution. An (ε, δ)-differentially private mechanism bounds the probability of any output on one dataset by e<sup>ε</sup> times its probability on the other, plus δ. Smaller ε generally means a stronger bound; δ allows a small failure probability. The guarantee depends on defining a person’s contribution and bounding its sensitivity.</p><p>For a count with sensitivity 1, the Laplace mechanism adds noise with scale 1/ε. Releasing many answers consumes privacy budget through composition; repeated releases cannot be treated as independent free disclosures. Noise may make small-group statistics unreliable, so check utility and subgroup impacts before release.</p><p>By contrast, k-anonymity groups records so each combination of selected quasi-identifiers appears at least k times. This does not by itself prevent inference when people in a group share a sensitive value, or protect against attributes omitted from the model. Encryption and tokenization address access to data, while anonymization and differential privacy address different disclosure risks.</p></div></details>
      <h2>Explore the technologies</h2><p class="muted">Choose a topic, then open a technology for its technical explanation, example, implementation steps and limitations.</p>
      <div class="toc">${Object.keys(cats).map(c => `<a href="#technologies" data-act="scroll" data-target="cat-${esc(c.replace(/\W+/g, '-'))}">${esc(c)}</a>`).join('')}</div></section>
      ${Object.entries(cats).map(([c, list]) => `<section class="panel" id="cat-${esc(c.replace(/\W+/g, '-'))}"><div class="eyebrow">Technology family</div><h2>${esc(c)}</h2><p class="category-intro">${esc(GUIDE_INTRO[c] || 'Explore the controls in this family.')}</p>
        ${list.map(([id, t]) => `<details class="tech"><summary><span class="tname">${esc(t.name)}</span><span class="cat">${esc(R.layers[t.layer].short)}</span></summary>
          <div class="tech-body"><div class="two"><div><div class="h4">How it works</div><p>${esc(t.how)}</p><p class="example"><b>Example.</b> ${esc(t.example)}</p></div>
          <div><div class="h4">Implementation steps</div><ol class="steps">${t.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol></div></div>
          <div class="two small"><div><div class="h4 ok">Protects against</div><ul>${t.protects.map(s => `<li>${esc(s)}</li>`).join('')}</ul></div>
          <div><div class="h4 no">Does not protect against</div><ul>${t.notProtects.map(s => `<li>${esc(s)}</li>`).join('')}</ul></div></div>
          ${t.sources.length ? `<div class="sources">Sources: ${t.sources.map(esc).join('; ')}</div>` : ''}</div></details>`).join('')}</section>`).join('')}`;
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
      ${R.rules.map(r => `<tr><td><b>${r.id}</b><div class="muted small">${esc(r.group)}</div></td><td>${esc(D.describe(r.when))}</td><td>${r.then.map(effectText).join('<br>')}</td><td>${esc(r.because)}</td><td class="small">${esc(r.source || '—')}</td></tr>`).join('')}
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
  classDef l1 fill:#eff2f8,stroke:#4b5f86,color:#1c2740
  classDef l2 fill:#eaf5f6,stroke:#2b7c87,color:#0f3a40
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
  classDef l3 fill:#ebf6ef,stroke:#1f7a4d,color:#0b3320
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
        <li><b>Known privacy failures and research.</b> Each question targets a factor that has decided real outcomes: who sees the data and whether they are trusted (central vs. local DP); whether the output is aggregate or about individuals (DP works for aggregates only); how many results are published (record-rebuilding attacks such as the 2010 Census reconstruction); how many attributes each record has (the Netflix and AOL re-identifications); whether several organizations hold the data (secure computation); and which laws apply.</li>
        <li><b>Regulations.</b> GDPR, CCPA/CPRA, COPPA and the PCI DSS industry standard decide the legal baseline and when de-identified data is outside the law.</li>
        <li><b>Industry guidance and deployments.</b> PCI tokenization guidelines, NIST key-management guidance, the 2020 Census, Apple and Google local DP, LinkedIn and Uber central DP, and federated learning at Google.</li>
      </ul>
      <h2>Three layers of protection</h2>
      <p>No single technology protects a data flow end to end: encryption does nothing for statistics that are published, and DP does nothing for a stolen database. Every recommendation card therefore combines <b>(1)</b> a legal and policy baseline, <b>(2)</b> protection of the data at rest, in transit and in use, and <b>(3)</b> protection of any output that leaves the company.</p>
      <h2>Principles built into the rules</h2>
      <ul>
        <li>Removing or coarsening identifiers is never enough on its own. k-anonymity is suggested only for small releases to contract-bound recipients, and always with a warning.</li>
        <li>Differential privacy is designed for aggregate analysis, not decisions about individuals. Its settings (ε, δ, sensitivity, total budget, budget resets) determine whether it actually protects anyone.</li>
        <li>Encryption controls who can read data, not what they learn from results. Secure computation hides each party's inputs but not what the output reveals, so it is paired with DP.</li>
        <li>Compliance is necessary but not sufficient. Regulation often lags technology, so legal notes appear next to the technical controls.</li>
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
  function go(screen, extra) {
    Object.assign(state, { screen }, extra || {});
    if (location.hash && location.hash !== '#advisor') location.hash = '#advisor';
  }

  function onClick(e) {
    if (e.target.id === 'detailModal') { closeDetail(); return; }
    if (e.target.closest('.brand')) { e.preventDefault(); go('home'); save(); location.hash = '#advisor'; render(); window.scrollTo(0, 0); return; }
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    const act = b.dataset.act, id = b.dataset.id;
    if (b.tagName === 'A') e.preventDefault();
    let keepScroll = false;
    switch (act) {
      case 'home': go('home'); break;
      case 'start': case 'addflow': go(state.companyDone ? 'pick' : 'company'); break;
      case 'company': go('company'); break;
      case 'company-next': state.companyDone = true; go('pick'); break;
      case 'case':
        if (state.flows.length && !confirm('Replace your current answers with the LumaMart example?')) return;
        loadCaseStudy(); break;
      case 'reset':
        if (!confirm('Clear all answers and start over?')) return;
        state = freshState(); break;
      case 'pick': {
        const t = S.templates[b.dataset.key];
        const f = newFlow(t.name, t.answers, t.summary, b.dataset.key);
        state.flows.push(f); go('q', { active: f.id, sec: 0 }); break;
      }
      case 'pick-blank': {
        const name = ($('#blankName').value || '').trim();
        const f = newFlow(name || `Data flow ${state.flows.length + 1}`);
        state.flows.push(f); go('q', { active: f.id, sec: 0 }); break;
      }
      case 'sec': state.sec = Number(b.dataset.sec); break;
      case 'next':
        if (state.sec < SECS.length - 1) state.sec++; else go('result');
        break;
      case 'prev':
        if (state.sec > 0) state.sec--; else go(flowComplete(activeFlow()) ? 'result' : 'pick');
        break;
      case 'view': go('result', { active: id }); break;
      case 'to-result': go('result'); break;
      case 'overview': go('overview'); break;
      case 'edit': go('q', { active: id, sec: 0 }); break;
      case 'del':
        if (!confirm('Remove this data flow?')) return;
        state.flows = state.flows.filter(f => f.id !== id); keepScroll = true; break;
      case 'detail': openDetail(b.dataset.flow, b.dataset.tech); return;
      case 'why-not': openWhyNot(b.dataset.flow, Number(b.dataset.idx)); return;
      case 'pane': {
        const box = b.closest('.more-box');
        box.querySelectorAll('.ptab').forEach(x => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-selected', on); });
        box.querySelectorAll('.pane').forEach(x => x.classList.toggle('on', x.dataset.pane === b.dataset.pane));
        return;
      }
      case 'close-detail': closeDetail(); return;
      case 'print': document.querySelectorAll('#main details').forEach(d => { d.open = true; }); window.print(); return;
      case 'md': download('privacy-plan.md', toMarkdown(), 'text/markdown'); return;
      case 'export': download('privacy-advisor-answers.json', JSON.stringify({ company: state.company, flows: state.flows }, null, 2), 'application/json'); return;
      case 'scroll': { const el = document.getElementById(b.dataset.target); if (el) el.scrollIntoView({ behavior: 'smooth' }); return; }
      default: return;
    }
    save();
    const y = window.scrollY;
    render();
    window.scrollTo(0, keepScroll ? y : 0);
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
          state.companyDone = true;
          state.flows = d.flows.map(f => newFlow(f.name, f.answers, f.summary, f.tpl));
          state.screen = 'overview'; save(); render();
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


  /* Course lecture citations stay in rules.json but are not shown on the site. */
  const LEC = String.raw`Lectures?\s+\d+(?:\s*(?:[-–,]|and)\s*\d+)*`;
  function stripLec(t) {
    if (typeof t !== 'string' || !/Lecture/.test(t)) return t;
    if (new RegExp(String.raw`^${LEC}$`).test(t.trim())) return '';
    return t
      .replace(new RegExp(String.raw`^${LEC}\s*\(([^)]*)\)$`), '$1')
      .replace(new RegExp(String.raw`\s*\(\s*${LEC}\s*\)`, 'g'), '')
      .replace(new RegExp(String.raw`\s*[,;]\s*${LEC}(?=\s*[);.]|\s*$)`, 'g'), '')
      .replace(new RegExp(String.raw`${LEC}\s*[,;]\s*(?!\d)`, 'g'), '')
      .trim();
  }
  function stripLecturesDeep(o, key) {
    if (Array.isArray(o)) return o.map(x => stripLecturesDeep(x, key)).filter(x => x !== '');
    if (o && typeof o === 'object') {
      Object.keys(o).forEach(k => { o[k] = stripLecturesDeep(o[k], k); });
      return o;
    }
    if (key === 'sources' && /^\s*Lectures?\s/.test(o)) return '';  // course-only citation
    return stripLec(o);
  }

  async function boot() {
    const main = $('#main');
    try {
      const [r, s] = await Promise.all([fetch('rules.json'), fetch('scenarios.json')]);
      if (!r.ok || !s.ok) throw new Error('HTTP ' + r.status + '/' + s.status);
      R = await r.json(); S = await s.json();
      stripLecturesDeep(R); stripLecturesDeep(S);
    } catch (err) {
      main.innerHTML = `<section class="panel"><h2>Could not load the rule files</h2>
        <p>The browser blocked loading <code>rules.json</code> (${esc(err.message)}). Opening <code>index.html</code> directly from disk does not allow this.</p>
        <p>Run a local server in the project folder and open the address it prints:</p>
        <pre>python3 -m http.server 8000\n# then open http://localhost:8000</pre>
        <p>or use the deployed website link.</p></section>`;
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
