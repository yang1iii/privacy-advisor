# E-Commerce Privacy Decision-Making Tool

ORCS 4201 Policy for Privacy Technologies, Fall 2026 — Junhao Che, Yi Yang, Diana Chu.

An interactive website that helps an e-commerce company choose privacy-preserving technologies for **each of its data flows** and decide how to implement them. It covers all four course topics (anonymization, differential privacy, cryptography, law and policy) plus two additional technologies: **tokenization** and **federated learning**.

## How it works

1. **Company profile**: where the customers are (GDPR / CCPA), whether CCPA thresholds are met, and whether the site serves children (COPPA).
2. **Data flows**: list the flows (e.g. card payments, merchant dashboards, partner sharing) or start from templates.
3. **Questions per flow**, in five groups: A Data · B Purpose & output · C Recipients & trust · D Law & policy · E Practical constraints. Every question explains why it is asked.
4. **Recommendation card per flow**, organized in three layers:
   - Layer 1: legal and policy baseline
   - Layer 2: protecting the data at rest, in transit and in use
   - Layer 3: protecting outputs that leave the company

   Each recommended technology shows its priority (Essential / Recommended / Consider), *why* it was chosen (with the answers that triggered it and the rule ID), suggested parameters (ε, δ, privacy budget, k and ℓ, token design, key management, FL configuration…), how it works, and what it does not protect. Each card also lists "not recommended" technologies with reasons, legal notes, social considerations (trust, fairness, transparency), conflicts, and the remaining risks. DP cards include an interactive privacy–accuracy calculator.

Other pages:
- **Technologies**: catalog of all 22 techniques.
- **Decision rules**: the full question list (Appendix A) and the rule table (Appendix B), generated live from `rules.json`.
- **Flowchart**: a printable Mermaid flowchart of the main decision path.
- **About**: how the criteria were chosen, limitations, and references.

The **Load case study (LumaMart)** button loads the hypothetical marketplace used in the paper (Section 6), with four flows: purchasing trends, recommendations, partner sharing and payments. Results can be printed or saved as PDF, downloaded as Markdown, or exported and imported as JSON.

## Files

| File | Contents |
|---|---|
| `index.html` | Page shell and navigation; loads Mermaid from a CDN for the flowchart |
| `style.css` | Styles, including print styles |
| `app.js` | Decision engine (evaluates JSON conditions, computes parameters) and the user interface |
| `rules.json` | **All decision logic**: questions, technology catalog, 53 decision rules |
| `scenarios.json` | Case-study company and flow templates |

### Editing rules (for Junhao and Diana)

Each rule in `rules.json` looks like this:

```json
{ "id": "TOK-01", "group": "Tokenization",
  "when": { "all": [ { "q": "data", "has": "card" }, { "q": "purpose", "has": "ops" } ] },
  "then": [ { "rec": "tokenization", "priority": "required" },
            { "param": "tokenization", "key": "Token design", "calc": "token_design" } ],
  "because": "Why this rule exists (shown to the user).",
  "source": "PCI DSS req. 3.5; Lecture 11" }
```

- Conditions: `has`, `hasAny`, `only` (multi-select); `eq`, `in` (single choice); `gte`, `lt` (numbers); combine with `all`, `any`, `not`; `{"always": true}`. Derived variables: `_external`, `_personal`, `_sensitive`, `_ccpa`, `_dp`.
- Effects: `rec` (recommend a technology with priority `required` / `recommended` / `consider`), `avoid` (not recommended, with `why`), `param` (implementation guidance: a fixed `value`, or a `calc` computed in `app.js` → `CALCS`), `note` (`legal` / `social` / `risk`).
- The Decision rules page updates automatically, so the paper's appendix can be copied from it.

To check the logic without a browser: `node -e "const E=require('./app.js'); ..."` (the engine exports itself under Node).

## Run locally

Browsers do not allow loading `rules.json` from a page opened by double-clicking `index.html`, so use a small local server:

```bash
cd privacy-advisor
python3 -m http.server 8000
# open http://localhost:8000
```

## Deploy

**GitHub Pages:** push this folder to a GitHub repository → Settings → Pages → Source: *Deploy from a branch*, branch `main`, folder `/ (root)` (or `/privacy-advisor` if it is a subfolder; Pages only supports root or `/docs`, so put the files at the root or in `docs/`). The site appears at `https://<user>.github.io/<repo>/`.

**Vercel:** `npx vercel` in this folder (framework preset: *Other*, no build command, output directory `.`).

No backend, database or API keys are needed.

## Disclaimer

Educational tool based on course material, regulations and industry guidance. It is not legal advice; the suggested parameters are starting points for discussion.
