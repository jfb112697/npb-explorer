# Finding the Best MLB Comp for an NPB Hitter

## Executive Summary

The best solution is **not** a single Euclidean distance over all available statistics, and it is not an NPB-to-MLB translation followed by a slash-line lookup. Build a **multi-view, league-relative, reliability-weighted nearest-neighbor model**. Estimate the NPB hitter’s underlying profile from up to three trailing seasons, park- and context-adjust what can be adjusted defensibly, shrink noisy rates toward appropriate priors, and compare a small number of distinct skill blocks: production, swing decisions and contact, power and contact quality, batted-ball direction, pitch-family performance, platoon shape, zone maps, defense, baserunning, and role. Compare those blocks with MLB player-seasons reduced to the **same common data schema**; do not reward MLB candidates for having xwOBA, per-ball tracking, or other fields unavailable for the NPB target. Baseball Savant’s own comparison product likewise uses customizable percentile profiles rather than implying that one metric defines a player ([Baseball Savant](https://baseballsavant.mlb.com/comparison-tool)).

The recommended product has two layers. A **core score** uses fields available across the full candidate era, so historical comps remain possible. An **enhanced score** adds tracking, zone, split, and distribution information only where both profiles support it. Rank candidates by an ensemble over bootstrap samples and reasonable weight perturbations, return the best season for each MLB player, and show the largest matching and mismatching blocks. Most importantly, allow the system to say **“no close comp”** when even the nearest candidate is unusual by the model’s own historical nearest-neighbor standard. A descriptive comp answers “which MLB hitter has a similar profile?” It does **not** answer “what will this NPB hitter do in MLB?” That second question requires a separately calibrated translation and projection model with wide uncertainty, especially because transition samples are small and selected ([FanGraphs](https://blogs.fangraphs.com/creating-a-projection-for-munetaka-murakami/), [Hardball Times](https://tht.fangraphs.com/a-theoretical-blueprint-for-improving-mles/)).

| Design choice | Recommended starting point | Why |
| --- | ---: | --- |
| Primary output | Best overall MLB player-season, plus four alternates | Preserves a concrete answer while showing nearby possibilities |
| Candidate unit | MLB player-season with a trailing three-year profile | Avoids comparing a stable NPB estimate with one noisy MLB season |
| Core comparison | Robust within-league, within-season scores | Prevents raw NPB and MLB run environments from being treated as equivalent |
| Recency weights | 0.60 / 0.27 / 0.13 for t, t−1, t−2 | A tunable exponential-decay starting point, not a claimed optimal constant |
| Main distance | Weighted block distance with capped robust feature distances | Interpretable, resilient to outliers, and avoids dominance by redundant stats |
| Distributional comparisons | Smoothed Jensen–Shannon distance; spatial EMD as sensitivity analysis | Appropriate for pitch-location, outcome, and spray distributions ([SciPy](https://docs.scipy.org/doc/scipy/reference/generated/scipy.spatial.distance.jensenshannon.html)) |
| Missing fields | Pairwise block availability plus fixed core requirements | Prevents silent mean-imputation and cross-era unfairness |
| Final ranking | Median ensemble rank and top-five selection frequency | Exposes unstable comps created by noise or arbitrary weights |
| Similarity display | Empirical distance percentile, not an absolute “92% identical” claim | A nearest-neighbor score has no natural probability interpretation |
| Abstention | “Strong,” “usable,” “weak,” or “no close comp” | Unique profiles should not receive forced, false-precision matches |

![Recommended NPB-to-MLB comp pipeline](npb_mlb_comp_pipeline.png)

## 1. What NPB Explorer Actually Supports

The inspected Teruaki Sato page contains a full standard line, PA, wRC+, wOBA, wOBAcon, ISO, run value, BB%, K%, HR%, league-relative percentiles, and six seasons of history. It also contains average EV and LA, hard-hit rate, barrel rate, average swing speed, maximum sprint speed, a detailed plate-discipline suite, positional fielding, and several baserunning opportunities and outcomes. Below those cards are directional spray results, five location-map views, left/right pitcher splits, fastball/breaking/off-speed splits, and game logs. The page’s underlying data come from official box scores and pitch-level play-by-play collected by the Nippon Baseball Data Repository, with NPB+ Hawk-Eye season aggregates added for tracking in 2026 ([NPB Explorer](https://npb-explorer.ironurn.workers.dev/player/2000051?season=2026), [Data Repository](https://github.com/armstjc/Nippon-Baseball-Data-Repository)).

The glossary is as important as the visible fields because it reveals where cross-league equivalence breaks down. NPB Explorer’s wRC+ is league- and season-adjusted but **not park-adjusted**; its fixed strike-zone box is not batter-specific; hard-hit and barrel labels follow NPB+ definitions; maximum sprint is a single fastest run rather than MLB’s sustained-speed metric; and PAA is a zone rating that lacks play difficulty, batted-ball speed, and fielder travel distance. The site also states that per-batted-ball tracking is unavailable, so xwOBA and xwOBAcon cannot be reconstructed from the season aggregates. These are not minor footnotes: they determine whether a field belongs in the core model, the enhanced model, or a low-weight caveat block ([NPB Explorer Primer](https://npb-explorer.ironurn.workers.dev/glossary)).

| Profile view | Fields visible or documented on NPB Explorer | Recommended use in an MLB comp |
| --- | --- | --- |
| Identity and role | Age, bats, throws, height, weight, primary and secondary positions, team, draft, seasons available | Candidate gates and low-weight role/physical features; never let body size dominate skill |
| Playing time | G, PA, AB, PA per game, positional games and innings | Reliability, durability/role, candidate eligibility; never compare raw season totals across 143- and 162-game schedules |
| Overall offense | wRC+, OPS+, wOBA, RV, AVG, OBP, SLG, OPS | Choose a small production representation; do not include every near-duplicate at full weight |
| Offensive components | BB%, K%, BB/K, HR%, XBH%, ISO, BABIP, 2B, 3B, HR, HBP, SH, SF | Core skill-shape features after denominator-aware shrinkage and context adjustment |
| Swing decisions | Swing%, O-Swing%, Z-Swing%, Z−O Swing%, first-pitch swing%, Zone%, P/PA | High-value core approach features; Zone% is pitcher treatment, not hitter discipline |
| Contact | Whiff%, Contact%, SwStr%, Z-Contact%, O-Contact%, K% | High-value core contact features, with redundancy control |
| Contact quality | wOBAcon, average EV, maximum EV if available in the corpus, average LA, HardHit%, Barrel%, bat speed | Power/contact-quality block; tracking gets moderate weight and only in comparable seasons |
| Batted-ball shape | Pull%, Cent%, Oppo%, spray chart, GO/AO, Pop%, IFH | Smoothed directional distribution and profile tilt; GO/AO is not a true GB/FB classification |
| Pitch-family profile | Seen, share, RV, AVG, SLG, Whiff% for fastball, breaking, off-speed | Convert RV to a per-pitch rate; compare three shared families, not fine Japanese pitch labels |
| Platoon profile | PA, AVG, OBP, SLG, OPS, HR, K%, BB% against LHP and RHP | Shrunken split performance plus a separate platoon-asymmetry feature |
| Zone maps | Pitches, Swing%, Whiff%, Hits, run value by location; fixed outlined zone | Separate pitcher attack, hitter decisions, contact, and damage; shrink cells before comparison |
| Defense | Position, innings, PAA, Out%, chances, outs, PM/9, errors | Same-position normalized and low-to-moderate weight; PAA is not OAA |
| Baserunning | SB, CS, SB%, attempts and attempt rate, wSB, XBT%, OOB, pickoffs, GIDP% | Opportunity-adjusted running profile; raw SB success needs league-era context |
| Speed | MaxSprint and supporting IFH, triples, XBT, GIDP signals | Use within-league percentile and low weight; do not equate the raw number with Statcast Sprint Speed |
| Time series | Season history and game logs | Recency weighting, change-point detection, reliability estimation, and bootstrap resampling |

## 2. Define the Comp Before Computing It

Use **“overall player comp”** to mean similar role, offensive shape, and—to a lesser extent—defensive and running profile at a comparable career point. That differs from an offense-only comp, a current-performance comp, a translated MLB-equivalence comp, and a projection comp. Age should therefore be a soft constraint in the default descriptive model, while same batting side and a compatible defensive role are stronger constraints. Baseball-Reference’s long-standing similarity system also distinguishes ordinary career similarity from age-based similarity, and academic descriptions of PECOTA describe nearest neighbors at the same age; neither precedent requires age to overwhelm current skills ([Baseball-Reference](https://www.baseball-reference.com/about/similarity.shtml), [Jensen et al.](https://faculty.wharton.upenn.edu/wp-content/uploads/2009/11/Shanejensen.traj09.pdf)).

The candidate pool should consist of **MLB player-seasons**, not one averaged record per MLB player. Start with the Statcast era for a consistent enhanced pool, but construct a common core schema that can extend further back if desired. For each candidate season, build the same trailing three-year profile used for the NPB target, using only information available at that time. Require a defensible minimum playing-time threshold—250 PA is a reasonable initial regular-player pool, with a 150–249 PA fallback explicitly flagged—and exclude pitcher batting records. Use one best season per MLB player in the displayed top five so the answer is not five near-duplicate seasons of the same person.

| Comp mode | Age treatment | Position treatment | Production weight | Intended question |
| --- | --- | --- | --- | --- |
| **Overall / default** | Soft penalty; prefer roughly ±3 years | Same group preferred; adjacent roles allowed with penalty | Moderate; skill shape remains dominant | “Whom does this NPB hitter most resemble as a player?” |
| Offense only | Very light | Ignore except as a descriptive label | Same core offense blocks; defense and running removed | “Whom does he resemble at the plate?” |
| Current season | Minimal | Current role only | Higher single-season weight | “Who had a similar season?” |
| Projection comp | Strong age and career-stage matching | Likely future role matters | Neighbor outcomes become a forecasting input | “Whose career path is a useful analogue?” |
| Translation-assisted | Soft age penalty plus aging adjustment | Compatible MLB role | Includes a separately estimated level adjustment | “Who resembles his estimated MLB-level talent?” |

## 3. Build Comparable, Denoised Profiles

Process NPB and MLB through the same sequence: **context adjustment → shrinkage → within-league normalization → recency aggregation**. For count-based rates, retain numerator and denominator rather than only the displayed percentage. Fit an empirical-Bayes prior by league, season, and meaningful role group, then estimate the posterior rate as \((x+\kappa p_0)/(n+\kappa)\), where \(\kappa\) is learned from split-half or year-to-year reliability rather than copied from a generic stabilization table. Apply the same principle to continuous aggregates with a variance-components model. Empirical-Bayes shrinkage is a standard way to prevent extreme small-sample rates from looking like established skill, while baseball reliability work shows that the necessary sample differs substantially by metric ([Variance Explained](http://varianceexplained.org/r/beta_binomial_baseball/), [Baseball Prospectus](https://www.baseballprospectus.com/news/article/17659/baseball-therapy-its-a-small-sample-size-after-all/)).

Normalize each feature within its own league and season using a robust percentile or rank-inverse-normal transform among non-pitchers with a common eligibility rule. This preserves the *shape* of unusual performance without asserting that a .300 NPB average and a .300 MLB average represent the same environment. Park-neutralize NPB outcomes before this step: the inspected wRC+ does not do it for you. Use multi-year, regressed park factors, ideally component factors for HR and other extra-base events, and adjust home and road performance separately when game-level data permit. Multi-year regression is preferable because single-season park estimates are noisy, and overly granular factors can introduce more variance than they remove ([FanGraphs](https://library.fangraphs.com/park-factors-5-year-regressed/), [Baseball IQ](https://baseballiq.substack.com/p/everything-youve-wanted-to-know-about)).

**Recency and change points.** Begin with season weights proportional to \(0.60,0.27,0.13\), applied after each season has been shrunk and normalized. For rate stats, a more exact implementation aggregates decay-weighted numerators and denominators before the final posterior calculation. Do not mechanically blend across an obvious swing, role, or injury change: detect a change point from game-level or rolling data, then either downweight the pre-change period or publish “current” and “established” profiles. A full-season 2026 tracking aggregate cannot be backfilled into 2021–2025 and then treated as observed history.

**Reliability and uncertainty.** Keep a standard error or reliability value beside every feature. Split-half reliability should be estimated with the actual NPB pitch, PA, BIP, chance, and inning denominators; use repeated game-block resampling rather than treating every pitch as independent. In the distance calculation, a difference supported by two stable estimates should matter more than the same difference between two noisy split estimates. PAA and platoon splits should naturally lose influence through this mechanism rather than through an arbitrary apology in the UI.

## 4. Feature Blocks and Matching Heuristics

The central heuristic is **block first, features second**. AVG, OBP, SLG, OPS, wOBA, and wRC+ contain overlapping information; Whiff%, Contact%, and SwStr% are also tightly related. Including them all at equal weight secretly makes overall production or contact dominate the comp. Use a compact set within each block, or fit a shrinkage covariance matrix and use a Mahalanobis within-block distance so correlated features do not receive duplicate votes. Mahalanobis distance accounts for scale and covariance, while a weighted mixed-data aggregation can combine those block distances with categorical gates and pairwise availability ([scikit-learn](https://scikit-learn.org/stable/modules/neighbors.html), [Gower research](https://pmc.ncbi.nlm.nih.gov/articles/PMC11654179/)).

The weights below are **engineering priors to validate**, not research findings. They deliberately make approach, contact, and power more important than RBI, raw home-run totals, body shape, or PAA. They also preserve an “overall player” answer without allowing noisy defense and sprint fields to overturn a clear offensive match. If tracking is missing, redistribute only the tracking portion of the power block to outcome-based power features; do not redistribute the entire model across unrelated blocks. Distribution distances should be standardized on historical candidate pairs before being combined with z-score feature distances.

| Block | Default weight | Preferred representation | Important heuristics |
| --- | ---: | --- | --- |
| Production level | **0.12** | Park-neutral wRC+ or wOBA z-score, wOBAcon, ISO | Use one overall production measure; RBI, runs, raw HR, and raw PA are not skill-shape inputs |
| Swing decisions and contact | **0.20** | O-Swing, Z-Swing, Z−O, first-pitch swing, Whiff, Z-Contact, O-Contact, BB%, K% | Separate selectivity, aggression, and contact; Zone% is a treatment/context feature |
| Power and contact quality | **0.17** | ISO, HR/PA, XBH/PA, wOBAcon; optional EV, max EV, LA, HardHit, Barrel, bat speed | Within-league percentiles for non-equivalent NPB+/Statcast definitions; max EV is supporting evidence, not the anchor |
| Batted-ball shape and spray | **0.09** | Smoothed Pull/Cent/Oppo composition, directional bins, average LA or GO/AO tilt | Compare direction, not stylized field distance; do not call GO/AO a true ground-ball rate |
| Pitch-family strengths | **0.10** | RV per 100 pitches, Whiff%, contact production, and seen share for three families | Performance and pitcher attack are separate subviews; avoid raw seasonal RV totals |
| Platoon shape | **0.06** | Shrunken vs-LHP and vs-RHP production/contact plus platoon asymmetry | Compare relative to the hitter’s own overall level and require split-specific reliability |
| Zone maps | **0.07** | Shrunken pitch distribution, Swing%, Whiff%, damage/RV per pitch on a common grid | Never compare raw cumulative cell RV; low-information cells borrow from neighbors and overall rates |
| Position and defense | **0.08** | Position compatibility, PAA per opportunity, Out%, PM/9, innings/role | Normalize PAA and Out% within position; older incomplete innings lower confidence |
| Baserunning and speed | **0.06** | Attempt rate, wSB per opportunity, XBT%, OOB, GIDP%, MaxSprint percentile | Emphasize opportunities and decisions; league rule changes affect raw SB% |
| Age, body, and role | **0.05** | Age distance, height/weight, PA/G, defensive workload | Increase age weight only in projection mode; height and weight are tie-breakers |

For scalar features, transform each value to a league-season robust z-score and compute a capped distance such as \(d_f=\min(3,\lvert z_{T,f}-z_{C,f}\rvert/\sqrt{1+SE_{T,f}^2+SE_{C,f}^2})\). The cap prevents one extreme or imperfect metric—especially PAA, max sprint, or a tracking aggregate—from overwhelming the rest of the profile. Within a block, use reliability-adjusted weights and either a weighted mean of feature distances or a shrinkage-Mahalanobis distance. Across blocks, use the fixed base weights above, modified only by prespecified availability and reliability rules. Gower’s weighted aggregation is a useful conceptual reference for mixed features, but it should not replace the baseball-specific block design ([Gower research](https://pmc.ncbi.nlm.nih.gov/articles/PMC11654179/)).

For spray, pitch-location, and other histogram views, apply empirical-Bayes or Dirichlet smoothing before calculating distance. **Jensen–Shannon distance** is a strong default because it is symmetric, bounded, and stable with zero cells; **earth-mover distance** is a useful sensitivity option for zone maps because moving mass one cell should cost less than moving it across the zone. For three-part spray compositions, a smoothed log-ratio distance is another defensible sensitivity analysis. Do not average five heatmap screenshots or compare color intensities: reconstruct the underlying counts and rates, and keep pitches seen, swing decisions, whiffs, and damage as separate maps ([SciPy](https://docs.scipy.org/doc/scipy/reference/generated/scipy.spatial.distance.jensenshannon.html), [EMD research](https://www.vldb.org/pvldb/vol15/p2517-yang.pdf)).

## 5. End-to-End Pseudocode

This pseudocode is intentionally explicit about data contracts and abstention. `COMMON_SCHEMA` means that both leagues are reduced to fields with equivalent baseball meaning, not necessarily equivalent raw definitions. `fit_reliability` and `fit_translation` are offline training steps; neither may see validation-player or future-season outcomes. The implementation can start with robust weighted distances and add covariance whitening later. A first production version should favor reproducibility and auditability over a learned black-box metric.

The ensemble is not cosmetic. It propagates sampling noise and reasonable weight uncertainty into the ranking, which lets the UI distinguish a stable best comp from a player who happened to win one arbitrary specification. The `NO_COMP_THRESHOLD` must be learned from historical pseudo-NPB MLB queries, not chosen because a score “feels” low. Similarity percentiles should describe rank within a reference distribution, while coverage and stability should be displayed separately.

```text
CONFIG:
    mode                 = "overall"       # or offense_only, current, projection
    trailing_seasons     = 3
    recency_decay        = 0.45            # tune; roughly 1, .45, .20 before normalization
    min_candidate_PA     = 250             # fallback 150 with small-sample flag
    min_core_coverage    = 0.80
    min_total_coverage   = 0.70
    bootstrap_reps       = 200
    top_K                 = 5
    base_block_weights   = {
        production: .12, discipline_contact: .20, power: .17,
        spray: .09, pitch_family: .10, platoon: .06, zone: .07,
        defense: .08, running: .06, age_body_role: .05
    }
    same_bats_required   = true
    allow_adjacent_pos   = true

OFFLINE TRAINING:
    npb = load_npb_boxscores_pbp_tracking_and_rosters()
    mlb = load_mlb_boxscores_pbp_statcast_and_rosters()

    # Remove xwOBA and other MLB-only fields from the matching inputs.
    mlb_common = project_to_common_npb_like_schema(mlb)

    # Fit only on the relevant training period.
    reliability[league, feature] = fit_reliability(
        split_half_by_game_blocks_and_adjacent_seasons,
        denominator = feature_specific_denominator
    )
    priors[league, season, role, feature] = fit_empirical_bayes_priors()
    park_factors[league, venue, component] = fit_multi_year_regressed_park_factors()
    reference[league, season] = fit_nonpitcher_reference_distributions()

    # Optional and separate from descriptive similarity.
    translation = fit_regularized_bridge_models(
        paired_adjacent_npb_mlb_player_seasons,
        controls = [age, park, league, playing_time, prior_level_experience],
        validation = leave_one_player_out
    )

    # MLB candidates are degraded to NPB-like inputs for honest threshold tuning.
    pseudo_queries = make_trailing_profiles(mlb_common)
    historical_NN_distances = evaluate_nearest_neighbor_distances(pseudo_queries)
    NO_COMP_THRESHOLD = quantile(historical_NN_distances, 0.90)  # validate sensitivity


FUNCTION build_profile(player_id, league, target_season):
    seasons = trailing_completed_or_current_seasons(
        player_id, target_season, max_n = CONFIG.trailing_seasons
    )

    for s in seasons:
        raw[s] = aggregate_raw_counts_and_maps(player_id, league, s)
        raw[s] = exclude_pitcher_batting_and_postseason(raw[s])
        raw[s] = apply_component_park_adjustments(raw[s], park_factors)

        # Examples of denominators: PA, swings, pitches in zone, BIP, split PA,
        # family pitches, steal opportunities, XBT opportunities, fielding chances.
        for feature in features(raw[s]):
            n = correct_denominator(raw[s], feature)
            prior = priors[league, s, role(raw[s]), feature]
            kappa = reliability[league, feature].prior_sample_size(n)
            estimate[s, feature] = shrink(raw[s], feature, n, prior, kappa)
            variance[s, feature] = posterior_or_bootstrap_variance(...)

        # Normalize within league-season; do not compare raw league environments.
        z[s] = robust_rank_normalize(estimate[s], reference[league, s])

        # Zone and spray maps get count smoothing before normalization/distance.
        z[s].zone = shrink_zone_cells_and_normalize(raw[s].zone)
        z[s].spray = smooth_composition(raw[s].spray)
        z[s].pitch_family = shrink_family_splits(raw[s].pitch_family)
        z[s].platoon = shrink_platoon_splits(raw[s].platoon)

    change = detect_material_profile_change(player_id, seasons, game_logs)
    weights = recency_weights(seasons, CONFIG.recency_decay)
    if change.is_real_and_recent:
        weights = downweight_pre_change_period(weights, change)
        flag_current_vs_established_profile = true

    profile = weighted_pool(z, estimate, variance, weights)
    profile.age = baseball_age_at_target_season(player_id, target_season)
    profile.role = defensive_role_and_playing_time(raw, weights)
    profile.coverage = observed_feature_and_block_coverage(raw)
    return profile


FUNCTION candidate_eligible(target, candidate):
    if candidate.PA < CONFIG.min_candidate_PA: return false
    if candidate.season_uses_postseason_or_pitcher_batting: return false
    if CONFIG.same_bats_required and candidate.bats != target.bats:
        return false                         # explicit fallback only if pool is tiny
    if not compatible_position_group(target.role, candidate.role):
        return false
    if candidate.profile lacks any mandatory core block:
        return false
    return true


FUNCTION scalar_block_distance(target, candidate, block):
    terms = []
    for f in common_features(target, candidate, block):
        uncertainty = sqrt(1 + target.var[f] + candidate.var[f])
        delta = abs(target.z[f] - candidate.z[f]) / uncertainty
        d = min(3.0, huber_or_identity(delta))
        reliability_weight = sqrt(target.rel[f] * candidate.rel[f])
        terms.append((d, base_feature_weight[f] * reliability_weight))

    if available_weight(terms) / base_weight(block) < minimum_block_coverage:
        return MISSING
    # Optional upgrade: replace with shrinkage-Mahalanobis distance inside block.
    return weighted_mean(terms)


FUNCTION distribution_distance(target, candidate, view):
    if view in ["spray", "pitch_locations"]:
        p = dirichlet_smoothed_distribution(target[view])
        q = dirichlet_smoothed_distribution(candidate[view])
        raw_d = jensen_shannon_distance(p, q, base=2)
    else if view in ["zone_swing", "zone_whiff", "zone_damage"]:
        # Cell values are rates per opportunity, not cumulative seasonal RV.
        raw_d = reliability_weighted_grid_distance(target[view], candidate[view])
    else:
        raw_d = predefined_distribution_metric(view)

    # Put distribution and scalar distances on a learned comparable scale.
    return min(3.0, robust_standardize_on_training_pairs(raw_d, view))


FUNCTION compare(target, candidate, weight_overrides = NONE):
    gates = position_and_age_penalties(target, candidate, CONFIG.mode)
    D = 0
    W = 0
    details = {}

    for block in CONFIG.base_block_weights:
        if block in ["spray", "pitch_locations", "zone"]:
            d = distribution_distance(target, candidate, block)
        else:
            d = scalar_block_distance(target, candidate, block)

        if d is MISSING:
            details[block] = {status: "unavailable"}
            continue

        w = effective_weight(block, weight_overrides, target, candidate)
        D += w * d
        W += w
        details[block] = {distance: d, weight: w,
                          top_matches: smallest_feature_deltas(block),
                          top_mismatches: largest_feature_deltas(block)}

    core_coverage = available_core_weight(target, candidate)
    total_coverage = W / sum(CONFIG.base_block_weights)
    if core_coverage < CONFIG.min_core_coverage or total_coverage < CONFIG.min_total_coverage:
        return INELIGIBLE_OR_CORE_ONLY_WITH_FLAG

    # Fixed block weights are renormalized only over genuinely common views.
    distance = D / W + gates
    return {distance, core_coverage, total_coverage, details}


FUNCTION find_mlb_comps(npb_player, target_season):
    target = build_profile(npb_player, "NPB", target_season)

    candidates = []
    for mlb_player_season in MLB_PLAYER_SEASONS:
        if candidate_season_uses_future_information: continue
        candidate = build_or_load_profile(mlb_player_season)
        if candidate_eligible(target, candidate):
            candidates.append(candidate)

    baseline = [compare(target, c) for c in candidates]

    ensemble_results = []
    for b in 1..CONFIG.bootstrap_reps:
        # Resample games/series blocks, not independent pitches, to preserve structure.
        target_b = bootstrap_profile(target, resample_unit="game_block")
        candidates_b = bootstrap_candidates_if_computational_budget_allows(...)
        weights_b = sample_reasonable_weights_around(CONFIG.base_block_weights)

        for c in candidates_b:
            result = compare(target_b, c, weights_b)
            ensemble_results.append(result)

    summary = aggregate_by_candidate(
        median_distance, mean_distance, median_rank,
        probability_of_top_1, probability_of_top_5, block_distance_intervals
    )

    # Prevent one player from filling every slot with adjacent seasons.
    ranked = sort(summary, by=[median_rank, median_distance])
    diverse = keep_best_season_per_mlb_player(ranked)

    best = first(diverse)
    no_close_comp = best.median_distance > NO_COMP_THRESHOLD \
                    or best.total_coverage < CONFIG.min_total_coverage

    return {
        target_profile_summary,
        best_comp = if no_close_comp then NONE_WITH_NEAREST_ILLUSTRATION else best,
        alternates = next_four(diverse),
        confidence = {
            coverage: best.total_coverage,
            stability: best.probability_of_top_5,
            data_limitations: tracking_zone_defense_and_split_caveats(best)
        },
        explanation = explain_match_and_mismatch_blocks(best),
        validation_version = model_and_data_version
    }
```

## 6. Translation, Tracking, and Other Cross-League Traps

Keep **profile similarity** and **level translation** separate. League-relative matching can identify a hitter with a similar combination of selectivity, contact, power, and role without asserting that NPB performance will transfer at a fixed rate. If a translation-assisted mode is desired, fit it from adjacent paired NPB/MLB seasons with regularization and leave-one-player-out validation. One recent analysis found only eight NPB-to-MLB hitters in its post-2019 group and nineteen in a broader historical check; it also showed that opposite-direction transitions produce materially different estimates and discussed selection bias from players entering MLB after strong NPB seasons. Those data support cautious, partially pooled translations—not a universal wRC+ subtraction or home-run multiplier applied to every profile ([FanGraphs](https://blogs.fangraphs.com/creating-a-projection-for-munetaka-murakami/)).

Tracking needs the same discipline. Average EV and LA have close conceptual MLB counterparts, but NPB+ hard-hit and barrel definitions may not match MLB’s 95-mph hard-hit threshold and EV/LA barrel classification, and MaxSprint is explicitly a single fastest sprint. MLB defines hard contact and barrels precisely, so raw equality would be a methodological accident rather than a safe assumption. Use **within-league percentile distance** as the default for these fields and estimate a raw-unit crosswalk only if enough bridge players with stable samples exist. Do not synthesize xwOBA from average EV and average LA: the expected metrics require the joint distribution of individual batted balls, which the NPB public aggregates do not contain ([MLB](https://www.mlb.com/glossary/statcast/hard-hit-rate), [NPB Explorer Primer](https://npb-explorer.ironurn.workers.dev/glossary)).

| Trap | Why it distorts comps | Correct handling |
| --- | --- | --- |
| Raw NPB vs raw MLB production | Different league quality, schedule, DH history, parks, and run environment | Park-adjust first, then compare league-season relative skill; translation is optional and separate |
| Comparing NPB wRC+ directly with FanGraphs MLB wRC+ | The NPB Explorer version is not park-adjusted | Build a park-neutral NPB version or use a consistent adjusted feature |
| Treating tracking labels as identical | NPB+ and Statcast definitions and denominators may differ | Within-league percentiles, moderate weights, bridge calibration when possible |
| Inventing expected stats from averages | Average EV and LA lose the per-ball joint distribution | Exclude xwOBA/xwOBAcon from the common schema |
| Matching Japanese pitch names literally | Shuuto, Japanese “sinker,” forkball, and MLB labels are not one-to-one | Use fastball/breaking/off-speed families; fine labels only in a research view |
| Using raw RV by pitch family or zone | It is partly playing time and pitch volume | RV per 100 pitches or per cell opportunity, with shrinkage |
| Treating Zone% as discipline | It measures how pitchers attack the hitter | Put it in the pitcher-treatment view, not swing decisions |
| Treating PAA as OAA | PAA lacks play difficulty and tracking information | Same-position percentile, low weight, high uncertainty |
| Treating MaxSprint as Statcast Sprint Speed | Single maximum versus a sustained-speed construct | Within-league percentile and low weight |
| Using older fielding innings uncritically | Pre-2023 lineup coverage can be incomplete | Reliability penalty and possible exclusion from the enhanced score |
| Comparing raw stolen-base success across eras | NPB and post-2023 MLB environments differ | League-era percentiles plus attempts, wSB, XBT, and OOB opportunities |
| Overweighting body and age | Can produce aesthetically familiar but mechanically poor comps | Low default weight; increase age only for projection mode |

## 7. Validation: There Is No Single Ground-Truth Comp

A nearest-neighbor model cannot be validated merely by showing that its outputs look plausible. Build several complementary tests. The most important is the **pseudo-NPB MLB test**: reduce rich MLB data to the NPB-like common schema, create trailing profiles, and measure whether the system retrieves the same player in adjacent seasons, recovers held-out feature blocks, and produces stable neighborhoods. This tests the actual asymmetric information condition rather than an unrealistically rich MLB-to-MLB matching task. Repeat the exercise inside NPB, but avoid letting identity persistence be the only objective; stable players are easier to retrieve even when the comps are not analytically useful.

For real NPB-to-MLB bridge players, run the model using only pre-transition NPB information and all preprocessing fitted without that player. The player’s eventual MLB profile is a **weak relevance label**, not proof that every other comp is wrong. More useful downstream tests ask whether neighbor-weighted MLB outcome distributions cover the actual transition and whether similarity-weighted translations beat simple league-wide deltas under leave-one-player-out validation. Research on MLEs specifically recommends accounting for aging, skill profile, regression, and uncertainty, which aligns with this layered evaluation strategy ([Hardball Times](https://tht.fangraphs.com/a-theoretical-blueprint-for-improving-mles/)). Grouped and temporal splitting is essential because repeated player-seasons and future information can otherwise leak into training.

| Validation test | Unit and split | Success measure | Main limitation |
| --- | --- | --- | --- |
| Adjacent-season self-retrieval | NPB and pseudo-NPB MLB; forward-time split | Same player in top 1/5/10; median rank | Favors stable attributes and does not prove scouting usefulness |
| Held-out block recovery | Hide pitch-family, zone, spray, or production block | Rank correlation and error between predicted and actual block | Tests coherence, not cross-league translation |
| Bootstrap stability | Game-block resamples and weight perturbations | Top-five frequency, rank interval, block-distance interval | Computational cost; resampling scheme must reflect dependence |
| Historical no-comp calibration | Pseudo-NPB MLB nearest-neighbor distances | Weak/no-comp flags align with genuinely unusual profiles | Threshold is model- and pool-specific |
| Bridge-player ranking | Leave one transitioning player out entirely | Actual post-transition MLB profile ranks reasonably highly | Small selected sample; actual self is not the only valid comp |
| Transition outcome coverage | Leave-one-player-out neighbor-weighted predictions | Interval coverage, MAE/RMSE, improvement over simple delta baseline | This validates projection utility, not pure similarity |
| Analyst/scout review | Blind pairwise or ranked comparisons | Preference, relevance, identified failure categories | Subjective and expensive; use structured rubric |
| Ablation | Remove one block or weight family at a time | Change in all above metrics and failure rates | More features can help one test and hurt another |
| Fairness/coverage audit | By age, bats, position, PA, team, season, tracking availability | No systematic degradation for a visible subgroup | Small subgroups need pooled uncertainty |

Tune weights against a **multi-objective score**, not only self-retrieval. A sensible objective combines adjacent-season retrieval, held-out-feature recovery, bootstrap stability, and transition performance, with a constraint that no single block dominates unless that is intentional. NDCG and related top-k measures can summarize analyst relevance judgments, but they require an explicit relevance scale and should not be presented as objective truth. Keep a fixed holdout era and a final set of bridge players untouched until all modeling choices are frozen.

## 8. What the User Should See

The result should be more useful than a name and a similarity score. Show the best MLB player and candidate season, four diverse alternates, a concise profile sentence, the three strongest matching blocks, and the two largest disagreements. A good explanation might say that two players share plus power, aggressive in-zone swings, high whiffs, and pull-side contact, while differing mainly on chase rate and defensive value. Show coverage and stability next to the result: “82% of weighted blocks available; selected in the top five in 76% of resamples” is more honest than “91% similar.” If the no-comp rule triggers, say so and provide the nearest players only as **partial-profile illustrations**.

Also offer focused alternatives without changing the default answer. “Best offensive comp,” “best current-season comp,” and “best age-path comp” can reuse the same infrastructure with published weight changes. Include a feature-level comparison table and, where available, spray and zone views using the same orientation and definitions. If a candidate wins because tracking was missing on one side, that is a bug in the presentation logic: missing blocks should be visibly excluded and covered by the confidence display, never converted into implicit average values.

```json
{
  "target": {"player": "NPB hitter", "season": 2026, "profile": "trailing_3_year"},
  "best_comp": {
    "mlb_player": "Candidate name",
    "mlb_season": 2024,
    "distance_percentile": 7.8,
    "assessment": "usable",
    "top5_stability": 0.76,
    "weighted_coverage": 0.82,
    "strongest_matches": ["discipline_contact", "power", "spray"],
    "largest_mismatches": ["platoon", "defense"]
  },
  "caveats": [
    "NPB+/Statcast tracking definitions are not assumed identical",
    "PAA and OAA are not treated as equivalent",
    "This is a profile comp, not an MLB performance projection"
  ]
}
```

## 9. Implementation Priorities and Failure Controls

A strong first version does not need learned metric optimization. Ship the common schema, park/context adjustments, empirical-Bayes shrinkage, three-year profiles, eight to ten interpretable blocks, and bootstrap stability first. Add zone EMD, covariance whitening, and translation-assisted mode only after ablation tests show that they improve held-out performance. The main engineering asset is not the distance function; it is a versioned data contract that records definitions, denominators, coverage, and reference pools for every feature. That contract prevents silent regressions when a feed changes or a new tracking season arrives.

The largest analytical risk is false confidence. A nearest neighbor always exists, even for an unprecedented player, and a precise score can make a weak match look authoritative. The second risk is redundancy: many attractive dashboard fields are transformations of the same outcomes. The third is asymmetric information: rich MLB data must be degraded to the NPB-like view for both matching and validation. Finally, do not use the pitcher algorithm for hitters or vice versa. Pitchers require role-specific models for starters and relievers, arsenal and command blocks, batter-faced denominators, and different aging and translation behavior.

| Priority | Build now | Defer until evidence supports it |
| --- | --- | --- |
| Data | Common schema, denominators, definitions, coverage flags, park factors | Fine-grained pitch-label crosswalks |
| Profile | Three-year decay, shrinkage, robust league-season scores | Complex nonlinear embeddings |
| Matching | Weighted blocks, capped distances, categorical gates | End-to-end learned metric with limited labels |
| Distributions | Smoothed JSD and reliability-weighted grid distances | High-dimensional image-based heatmap similarity |
| Uncertainty | Game-block bootstrap and weight sensitivity | Overly narrow parametric confidence claims |
| Evaluation | Pseudo-NPB MLB tests, ablations, no-comp thresholds | Optimizing only for attractive famous comps |
| Translation | Separate regularized bridge model with broad intervals | Universal raw-stat conversion factors |

## Bottom Line

Use a **common-schema, multi-block, reliability-weighted ensemble**. The default comp should be driven mostly by approach, contact, power, and batted-ball shape; production should establish level without receiving duplicate votes through six correlated metrics; splits and heatmaps should add nuanced evidence only after shrinkage; and PAA, MaxSprint, and tracking labels should have bounded influence. Candidate seasons should be constructed with the same trailing-window logic as the NPB target, and MLB-only information should never leak into the similarity calculation. These choices directly address the fields and limitations exposed by NPB Explorer rather than assuming Statcast parity ([NPB Explorer Primer](https://npb-explorer.ironurn.workers.dev/glossary)).

The product should return a ranked set of interpretable comps, not pretend that one player is a uniquely correct answer. Report the best overall comp when the historical distance threshold supports it, show alternate profiles and mismatches, and abstain when the target is too unusual or the common coverage is too weak. If the next goal is forecasting MLB production, use the resulting neighborhood as one input to a separately validated translation and aging model, with uncertainty that reflects the small and selected cross-league transition sample. That separation is what makes the comp both useful and intellectually defensible.
