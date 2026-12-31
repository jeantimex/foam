/// The numbers of the glass for shared/bubbles.wgsl: a gentler stream, ten times as large as in life.
fn bubble_rules() -> BubbleRules {
  var rules: BubbleRules;
  rules.plunge = vec2f(0.25, 1.4);
  // The water is deep everywhere, and new bubbles look for a full place themselves.
  rules.ahead = vec2f(-2.0, -1.0);
  rules.shallow = 1.0;
  rules.tumbling = vec2f(25.0, 90.0);
  rules.tumblingSpeed = vec2f(-2.0, -1.0);
  rules.tumblingShare = 0.35;
  rules.tumblingShallow = 1.0;
  rules.rise = 0.12;
  rules.riseOfLarge = 0.32;
  rules.fastest = 0.8;
  rules.reach = 1.0;
  // Most only brush past each other, for the water between them must drain first.
  rules.joins = 10.0;
  rules.joinsClosing = 0.0;
  rules.parting = -100.0;
  // In life a larger bubble would break up again.
  rules.limit = 0.014;
  return rules;
}
