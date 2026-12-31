/// The numbers of the basin for shared/bubbles.wgsl: water that falls from a chute. Under the tap bubbles meet from further away, because
/// they are drawn into the wake of others, and grow larger.
fn bubble_rules() -> BubbleRules {
  let faucet = params.outlet.w > 0.0;
  var rules: BubbleRules;
  rules.plunge = vec2f(0.45, 1.7);
  rules.ahead = vec2f(0.5, 0.8);
  rules.shallow = 0.03;
  rules.tumbling = vec2f(38.0, 120.0);
  rules.tumblingSpeed = vec2f(0.5, 1.6);
  rules.tumblingShare = 0.03;
  rules.tumblingShallow = 0.3;
  // Fine ones linger as a milky cloud. Under the tap they wait for others.
  rules.rise = select(0.06, 0.04, faucet);
  rules.riseOfLarge = select(0.32, 0.30, faucet);
  rules.fastest = 1.0;
  rules.reach = select(1.0, 1.7, faucet);
  rules.joins = select(12.0, 18.0, faucet);
  rules.joinsClosing = select(45.0, 67.5, faucet);
  rules.parting = -0.02;
  rules.limit = select(0.0024, 0.018, faucet);
  return rules;
}
