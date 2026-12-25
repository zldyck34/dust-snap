// The drawing programs that run on the graphics card.
// Positions called "uv" run from 0 to 1 across the picture, from the top left.
// The dials of each style (fireMid, gravity, glitch...) are explained in styles.js.
// "q" is the clock of the effect. Every flake of you has its own time to break off.
globalThis.DustSnapShaders = (() => {
  const SHARED = `
    uniform float aspect;            // picture width / height
    uniform float q;
    uniform vec3 hand;               // your snapping hand (xy); z is 1 if it was found
    uniform float wind;              // 1 = blows to the right, -1 = to the left
    uniform float everything;        // 1 = treat the whole picture as you (practice)
    uniform sampler2D person, matter, room, light, spread;
    uniform vec4 personArea, matterArea;
    uniform vec2 shift;
    uniform vec3 fireCold, fireMid, fireHot, charTint;
    uniform float charAmount, carry;

    float hash(vec2 p) {
      vec3 a = fract(vec3(p.xyx) * 0.1031);
      a += dot(a, a.yzx + 33.33);
      return fract((a.x + a.y) * a.z);
    }
    float noise(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
                 mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
    }
    float cloud(vec2 p) {
      return noise(p) * 0.55 + noise(p * 2.13 + 17.0) * 0.29 + noise(p * 4.41 + 41.0) * 0.16;
    }

    // What the AI says about a spot: person, hair, clothes, skin.
    vec4 ask(sampler2D answer, vec4 area, vec2 uv) {
      vec2 p = (uv - area.xy) / area.zw;
      vec2 inside = step(vec2(0), p) * step(p, vec2(1));
      return textureLod(answer, p, 0.0) * inside.x * inside.y;
    }

    // The empty room, moved and lit to match what the camera sees now.
    vec3 emptyRoom(vec2 uv) {
      return min(textureLod(room, uv + shift, 0.0).rgb * textureLod(light, uv, 0.0).rgb, 1.0);
    }

    // Your exact outline. The AI decides, and where it is unsure (hair, edges),
    // the difference from the empty room settles it.
    float outline(vec2 uv, vec3 picture) {
      float sure = ask(person, personArea, uv).r;
      vec3 d = abs(picture - emptyRoom(uv));
      float differs = smoothstep(0.09, 0.26, d.r + d.g + d.b);
      float unsure = 1.0 - abs(sure * 2.0 - 1.0);
      return max(smoothstep(0.32, 0.62, sure + (differs - 0.5) * 0.7 * unsure), everything);
    }

    // Splits the surface into irregular flakes, like dried mud.
    // Returns the flake's centre (xy), distance to the nearest crack (z), its random number (w).
    vec4 flakeAt(vec2 p) {
      vec2 i = floor(p), middle = vec2(0), id = vec2(0);
      float near = 9.0, next = 9.0;
      for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        vec2 c = i + vec2(x, y);
        vec2 at = c + 0.5 + (vec2(hash(c), hash(c + 57.3)) - 0.5) * 0.85;
        float d = distance(p, at);
        if (d < near) { next = near; near = d; middle = at; id = c; }
        else if (d < next) next = d;
      }
      return vec4(middle, next - near, hash(id + 9.1));
    }

    // Skin breaks into small plates, clothes into larger ones, hair into long slivers.
    vec2 flakeScale(vec4 stuff) {
      return 46.0 * (stuff.g > 0.5 ? vec2(2.3, 0.5) : stuff.b > 0.5 ? vec2(0.84) : vec2(1.25));
    }
    // A ragged wave that spreads over your body, in the order planned by snap-origin.js.
    float waveTime(vec2 uv) {
      float order = textureLod(spread, clamp((uv - matterArea.xy) / matterArea.zw, 0.0, 1.0), 0.0).r;
      // Close to the snapping hand the edge is calmer, so it clearly starts at the fingers.
      float ragged = mix(1.0, mix(0.25, 1.0, smoothstep(0.0, 0.35, order)), hand.z);
      return mix(0.17, 0.10, hand.z) + mix(0.62, 0.66, hand.z) * order
        + (cloud(uv * vec2(aspect, 1) * 5.0) - 0.5) * 0.42 * ragged;
    }
    // When this spot breaks off. Also gives the flake it belongs to.
    float crumbleTime(vec2 uv, vec4 stuff, out vec4 flake) {
      vec2 p = uv * vec2(aspect, 1), scale = flakeScale(stuff);
      flake = flakeAt(p * scale + (vec2(noise(p * 90.0), noise(p * 90.0 + 31.0)) - 0.5) * 0.5);
      flake.xy /= scale;
      float t = waveTime(flake.xy / vec2(aspect, 1)) + (flake.w - 0.5) * 0.12;
      return clamp(t + (hash(floor(p * 420.0)) - 0.5) * 0.014, 0.05, 0.98);
    }

    // Glowing colour from dull (0) to brightest (1).
    vec3 fire(float heat) {
      return mix(mix(fireCold, fireMid, smoothstep(0.0, 0.5, heat)), fireHot, smoothstep(0.5, 1.0, heat));
    }`;

  const HEAD = '#version 300 es\n    precision highp float;\n    precision highp sampler2D;\n';

  const FULL_PICTURE = HEAD + `
    out vec2 uv;
    uniform float flip;              // -1 when drawing into the memory picture
    void main() {
      vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
      uv = vec2(p.x, 1.0 - p.y);
      gl_Position = vec4((p * 2.0 - 1.0) * vec2(1, flip), 0, 1);
    }`;

  // Remembers every part of you as it looked at the moment it broke off, so the dust
  // starts from where you really are, even while you move.
  const MEMORY = HEAD + `
    in vec2 uv;
    out vec4 color;
    uniform sampler2D live;
    uniform float keepAll;           // 1 = refresh everything (when coming back)
    ${SHARED}
    void main() {
      vec4 flake;
      if (keepAll < 0.5 && crumbleTime(uv, ask(matter, matterArea, uv), flake) < q) discard;
      vec3 now = texture(live, uv).rgb;
      color = vec4(now, outline(uv, now));
    }`;

  // Shared by the two glitch programs. The glitch copies how compressed video really breaks:
  // now and then a full picture is sent, and in between only "move this block over there".
  // When data goes missing, the moves are applied to the wrong picture, and it smears.
  const GLITCH = `
    const float BLOCKS = 45.0;       // blocks from top to bottom: 16 pixels each at 720p
    float glitchDone() { return clamp(q / 1.30, 0.0, 1.0); }
    float glitchBeat() { return floor(q * 36.0); }      // about 15 steps a second
    // How bad the connection is: calm at first, then in bursts, then hopeless.
    float trouble(float done, float beat) {
      float burst = step(0.5, hash(vec2(floor(beat / 3.0), 3.0)));
      return smoothstep(0.0, 0.07, done) * mix(mix(0.22, 0.85, burst), 1.0, smoothstep(0.25, 0.65, done));
    }`;

  // Keeps a damaged video of you, made from its own last picture. Blocks that arrive show you
  // live. Blocks that are lost keep their old content and only get pushed around.
  const SIGNAL = HEAD + `
    in vec2 uv;
    out vec4 color;
    uniform sampler2D live, signal;
    uniform float newBeat;           // 1 when a new step begins
    uniform float restart;           // 1 = start from you, 2 = start from nothing
    ${SHARED}
    ${GLITCH}
    void main() {
      if (restart > 1.5) { color = vec4(0); return; }
      vec3 now = texture(live, uv).rgb;
      vec4 arrived = vec4(now, outline(uv, now));
      float done = glitchDone(), beat = glitchBeat(), bad = trouble(done, beat);
      if (restart > 0.5 || bad <= 0.0) { color = arrived; return; }

      vec2 block = floor(uv * vec2(aspect, 1) * BLOCKS);
      float strip = floor(block.y / 2.0), third = floor(beat / 3.0);
      // Single blocks get lost...
      bool lost = hash(block + floor(beat / 2.0) * 1.7) < bad * mix(0.30, 0.94, smoothstep(0.08, 0.6, done));
      // ...and one error ruins the rest of its strip, from there to the right.
      bool ruined = block.x > hash(vec2(strip, third)) * aspect * BLOCKS && hash(vec2(strip, third + 60.0)) < 0.62 * bad;
      // Sometimes all of you freezes for a moment.
      bool frozen = hash(vec2(floor(beat / 2.0), 17.0)) < 0.34 * bad;
      // And sometimes a full picture gets through, and for an instant you are clean again.
      bool healed = done < 0.72 && hash(vec2(floor(beat / 4.0), 99.0)) > 0.84;
      if (healed || !(lost || ruined || frozen)) { color = arrived; return; }

      vec2 push = vec2(0);
      if (!frozen && newBeat > 0.5) {
        // Neighbouring blocks move alike, which is what makes the smear look like melting.
        float way = noise(block * 0.10 + floor(beat / 7.0) * 3.7) * 12.6;
        push = vec2(cos(way), sin(way) * 0.7 + 0.25) * (0.15 + noise(block * 0.23 + 30.0)) * 0.032 * bad;
        if (ruined) push += vec2(hash(vec2(strip, third + 80.0)) < 0.5 ? -0.022 : 0.022, 0);
      }
      vec2 size = vec2(textureSize(signal, 0));
      color = texture(signal, uv - floor(push / vec2(aspect, 1) * size + 0.5) / size);
    }`;

  // Draws the live room, the part of you that is still there, and the room behind the rest.
  const PICTURE = HEAD + `
    in vec2 uv;
    out vec4 color;
    uniform sampler2D live, memory;
    uniform float end, tick, charLead, grain, smokeAmount, glitch;
    uniform sampler2D signal;
    uniform vec3 smokeTint;
    ${SHARED}

    // Thin smoke trailing off the places that just broke away.
    float smoke(vec2 p) {
      float sum = 0.0;
      for (int i = 1; i <= 5; i++) {
        float k = float(i);
        vec2 drift = vec2(0.038 * wind, -0.030) * k;
        vec2 curl = vec2(noise(p * 9.0 - q * 5.0 + k), noise(p * 9.0 + 40.0 + q * 4.0 + k)) - 0.5;
        vec2 from = p - drift + curl * 0.03 * k;
        float since = q - waveTime(from) - k * 0.03;
        sum += texture(memory, from).a * smoothstep(0.0, 0.06, since) * (1.0 - smoothstep(0.08, 0.34, since)) / k;
      }
      return sum * smoothstep(0.35, 0.8, cloud(p * vec2(aspect, 1) * 11.0 - vec2(q * 5.0 * wind, -q * 3.0)));
    }

${GLITCH}
    // Shows the damaged video of you (see SIGNAL) on top of the room, with the faults a
    // decoder adds: rows out of place, too little data, wrong colours, broken detail.
    vec3 brokenSignal(vec3 behind) {
      float done = glitchDone(), beat = glitchBeat(), bad = trouble(done, beat);
      vec2 grid = vec2(aspect, 1.0) * BLOCKS;
      float strip = floor(uv.y * BLOCKS / 2.0);          // video is sent in strips of blocks

      // A strip decoded from the wrong place lands a few whole blocks to the side.
      float torn = step(1.0 - 0.24 * bad, hash(vec2(strip, floor(beat / 2.0) + 5.0)));
      vec2 at = uv + vec2(floor((hash(vec2(strip, beat)) - 0.5) * 11.0) / grid.x * torn, 0);
      vec2 block = floor(at * grid);
      vec4 you = texture(signal, at);

      // Too little data: a block keeps only its four rough corners, and your edge turns square.
      float coarse = step(1.0 - 0.80 * bad * smoothstep(0.02, 0.35, done), hash(block + floor(beat / 3.0) * 2.1 + 11.0));
      if (coarse > 0.5) {
        vec2 f = clamp(fract(at * grid) * 2.0 - 0.5, 0.0, 1.0);
        vec4 a = texture(signal, (block + vec2(0.25, 0.25)) / grid), b = texture(signal, (block + vec2(0.75, 0.25)) / grid);
        vec4 c = texture(signal, (block + vec2(0.25, 0.75)) / grid), d = texture(signal, (block + vec2(0.75, 0.75)) / grid);
        you = mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        you.rgb = floor(you.rgb * 14.0 + 0.5) / 14.0;
        you.a = step(0.4, (a.a + b.a + c.a + d.a) / 4.0);
      }

      // Video stores brightness and colour apart, so they break apart. Colour comes in
      // larger blocks, slips out of place, and when it is lost turns green or magenta.
      float light = dot(you.rgb, vec3(0.299, 0.587, 0.114));
      vec3 beside = mix(you.rgb, texture(signal, at + vec2((hash(vec2(strip, floor(beat / 4.0) + 70.0)) - 0.3) * 0.030 * bad, 0)).rgb, step(0.05, bad));
      vec2 tone = vec2(beside.b, beside.r) - dot(beside, vec3(0.299, 0.587, 0.114));
      tone *= vec2(0.564, 0.713);
      float length_ = 3.0 + floor(hash(vec2(block.y, 13.0)) * 16.0);
      float stretch = floor((block.x + hash(vec2(block.y, floor(beat / 3.0))) * 40.0) / length_);
      float wrong = step(1.0 - 0.24 * bad * smoothstep(0.12, 0.55, done), hash(vec2(stretch, block.y + floor(beat / 3.0) * 3.0)));
      float which = hash(vec2(stretch * 3.0, block.y + 31.0));
      tone += wrong * (which < 0.5 ? vec2(-0.14, -0.17) : which < 0.8 ? vec2(0.12, 0.17) : vec2(0.20, -0.09)) * (0.55 + 0.6 * hash(vec2(stretch, 53.0)));

      // Damaged detail: each small square is a sum of wave patterns. With the wrong numbers
      // one single pattern shows up as stripes or a checkerboard.
      // Some errors hit one square, some a bigger one, some a whole run of them.
      float kind = hash(floor(block / vec2(5, 2)) + floor(beat / 4.0) * 9.1);
      float per = kind < 0.45 ? 2.0 : kind < 0.80 ? 1.0 : 0.5;            // squares per block
      vec2 square = floor(at * grid * per), dot8 = floor(fract(at * grid * per) * 8.0) + 0.5;
      vec2 run = vec2(1.0 + floor(hash(vec2(square.y, 47.0)) * 6.0), 1);
      float damaged = step(1.0 - 0.13 * bad * smoothstep(0.12, 0.6, done), hash(floor(square / run) + floor(beat / 2.0) * 5.3));
      vec2 waves = floor(vec2(hash(square + 3.0), hash(square + 8.0)) * 7.0);
      vec2 more = floor(vec2(hash(square + 37.0), hash(square + 43.0)) * 4.0);
      float pattern = 0.65 * cos(3.14159 * dot8.x * waves.x / 8.0) * cos(3.14159 * dot8.y * waves.y / 8.0)
        + 0.35 * cos(3.14159 * dot8.x * more.x / 8.0) * cos(3.14159 * dot8.y * more.y / 8.0);
      light += damaged * pattern * (0.08 + 0.30 * hash(square + 19.0));
      tone += damaged * (vec2(hash(square + 23.0), hash(square + 29.0)) - 0.5) * 0.18;

      // Strip by strip the blocks stop arriving. Just before that they blink.
      float end_ = mix(0.40, 0.99, hash(vec2(strip, 41.0)) * 0.55 + hash(floor(block / vec2(3, 1)) * 1.3 + 7.0) * 0.45);
      float here = step(done, end_) * step(done, 0.99);
      here *= 1.0 - step(end_ - 0.07, done) * step(0.5, hash(block + beat * 1.9));
      // Now and then all of you drops out for a moment.
      here *= 1.0 - step(0.45, done) * step(0.84, hash(vec2(beat, 21.0)));

      vec3 shown = vec3(light + 1.403 * tone.y, light - 0.344 * tone.x - 0.714 * tone.y, light + 1.773 * tone.x);
      return mix(behind, clamp(shown, 0.0, 1.0), you.a * here);
    }

    void main() {
      vec3 now = texture(live, uv).rgb;
      vec3 empty = emptyRoom(uv);
      // A still photo has frozen grain. Fresh grain keeps it looking like live video.
      empty += (hash(gl_FragCoord.xy + mod(tick, 61.0) * 17.3) - 0.5) * 0.012;
      // The room stays live while you crumble. Only once all of you is gone does it
      // fade, unnoticed, to the matched picture, which keeps you hidden for sure.
      float settled = smoothstep(1.02, end * 0.97, q);
      vec3 result = mix(now, empty, settled);

      float near = 0.0;              // on you, or just beside you
      for (int i = 0; i < 8; i++) {
        float a = float(i) * 0.7854;
        near = max(near, ask(person, personArea, uv + vec2(cos(a) / aspect, sin(a)) * 0.021).r);
      }
      near = max(smoothstep(0.06, 0.35, max(near, ask(person, personArea, uv).r)), everything);

      if (glitch > 0.5) {
        color = vec4(brokenSignal(mix(result, empty, near)), 1);
        return;
      }
      if (near > 0.004) {
        vec4 stuff = ask(matter, matterArea, uv), flake;
        float left = crumbleTime(uv, stuff, flake) - q;   // time until this flake goes
        vec2 p = uv * vec2(aspect, 1);

        // Hot air bends the picture close to the break.
        float heat = exp(-abs(left) * 16.0);
        vec2 bend = vec2(noise(p * 34.0 + q * 22.0), noise(p * 34.0 + 70.0 - q * 22.0)) - 0.5;
        vec3 skin = texture(live, uv + bend * 0.005 * heat).rgb;
        // Average a few neighbours, so camera noise does not roughen your outline.
        vec2 px = 1.0 / vec2(textureSize(live, 0));
        vec3 soft = now * 0.36 + 0.16 * (texture(live, uv + vec2(px.x, 0)).rgb + texture(live, uv - vec2(px.x, 0)).rgb
          + texture(live, uv + vec2(0, px.y)).rgb + texture(live, uv - vec2(0, px.y)).rgb);
        float you = outline(uv, soft);

        // The surface dries and chars, each flake a little differently.
        float charred = smoothstep(charLead, 0.0, left);
        float grey = dot(skin, vec3(0.3, 0.59, 0.11));
        float sandy = 1.0 + grain * (hash(floor(p * 480.0)) - 0.5);
        skin = mix(skin, grey * charTint * sandy, min(charred * (0.45 + 0.4 * flake.w) * charAmount, 1.0));
        // Light from the top left catches one side of each curled flake.
        vec2 slope = normalize(p - flake.xy + 1e-5);
        float curl = (1.0 - smoothstep(0.02, 0.45, flake.z)) * charred;
        skin *= 1.0 + dot(slope, vec2(-0.6, -0.8)) * 0.55 * curl - 0.18 * curl;

        // Long cracks run ahead, then a fine web of small ones opens up.
        // Hair does not crack. It smoulders from strand to strand instead.
        float hair = smoothstep(0.35, 0.65, stuff.g);
        vec4 plate = flakeAt(p * 10.0 + (cloud(p * 26.0) - 0.5) * 1.3);
        float early = smoothstep(0.26, 0.08, left) * (1.0 - hair);
        float longCrack = (1.0 - smoothstep(0.01, 0.03 + 0.05 * early, plate.z)) * early;
        float open = smoothstep(0.13, 0.0, left);
        float width = mix(1.0, 0.55, hair);
        float fineCrack = (1.0 - smoothstep(0.02, 0.05 + 0.20 * open * width, flake.z)) * open;
        float pulse = 0.75 + 0.25 * noise(p * 30.0 + q * 30.0);
        float crack = min(max(longCrack * 0.8, fineCrack) * pulse, 1.0);
        // Orange walls, a thin white-hot core, and a soft glow around both.
        float core = max((1.0 - smoothstep(0.0, (0.05 + 0.05 * open) * width, flake.z)) * open * open,
                         (1.0 - smoothstep(0.0, 0.022, plate.z)) * early * early * 0.55) * pulse;
        skin = mix(skin, fire(0.22 + 0.36 * max(open, early * 0.5) * pulse), crack * 0.92);
        skin = mix(skin, fire(0.95), core * 0.85);
        skin += fireMid * 0.52 * (exp(-flake.z * 9.0) * open * open + exp(-plate.z * 16.0) * early * 0.5) * 0.38 * pulse;
        // Warm light spilling onto you from the break.
        skin += fireMid * 0.42 * exp(-max(left, 0.0) * 26.0) * 0.55;

        float gone = smoothstep(0.003, -0.003, left);
        vec3 inside = mix(skin, empty, gone);
        // Just beside you, switch to the matched room too. That hides any leftover fringe.
        vec3 beside = mix(now, empty, max(gone, settled));
        result = mix(result, mix(beside, inside, you), near);
        // A warm glint races over you from the snap.
        float away = distance(p, hand.xy * vec2(aspect, 1));
        float glint = exp(-pow((away - q * 3.2) * 11.0, 2.0)) * exp(-q * 11.0) * smoothstep(0.0, 0.02, q);
        result += fireMid * 0.55 * glint * 0.4 * you * (1.0 - gone) * hand.z;
      }

      // The flash between your fingers.
      float reach = distance(uv * vec2(aspect, 1), hand.xy * vec2(aspect, 1));
      float flash = smoothstep(0.0, 0.008, q) * exp(-q * 20.0) * hand.z;
      result += (fireHot * exp(-reach * reach * 2600.0) * 1.3
        + fireMid * exp(-reach * 26.0) * 0.55) * flash;

      float haze = smoke(uv);
      result = mix(result, smokeTint, min(haze, 1.15) * smokeAmount);
      color = vec4(result, 1);
    }`;

  // Moves every speck. A speck's place depends only on its age, so running the clock
  // backwards brings each one home along exactly the same path.
  const DUST_MOVE = HEAD + `
    uniform sampler2D memory;
    uniform float tail, height, perQ;   // perQ: seconds for q to grow by 1
    uniform ivec2 grid;
    uniform vec2 airflow;
    uniform vec3 ashTint;
    uniform float gravity, swirls, sparks, glowing, twinkle, strands, puffs;
    flat out vec4 tint;      // colour, and how solid it is
    flat out vec4 look;      // direction it points (xy), stretch (z), kind (w)
    flat out vec4 extra;     // glow, random number, size in pixels, edge softness in pixels
    ${SHARED}

    vec2 swirl(vec2 p) {
      const float e = 0.06;
      return vec2(noise(p + vec2(0, e)) - noise(p - vec2(0, e)),
                  noise(p - vec2(e, 0)) - noise(p + vec2(e, 0))) / (2.0 * e);
    }
    // Speed of the air: a rising breeze, big curls, and small eddies inside them.
    vec2 air(vec2 p, float age, float lift) {
      vec2 breeze = vec2((0.30 + 0.30 * noise(p * 2.0 + 5.0)) * wind, -0.16 - 0.24 * noise(p * 2.0 + 25.0));
      return breeze * airflow * (0.08 + 1.0 * age) * lift + swirls * (
          swirl(p * 3.2 + vec2(-age * 0.7, age * 0.4)) * 0.24 * (0.15 + age)
        + swirl(p * 9.5 + vec2(age * 1.1, 3.0)) * 0.17 * smoothstep(0.08, 0.6, age)
        + swirl(p * 27.0 + 11.0) * 0.06 * smoothstep(0.15, 0.7, age));
    }

    void hide() {
      gl_Position = vec4(2, 2, 2, 1);
      gl_PointSize = 1.0;
      tint = vec4(0); look = vec4(1, 0, 1, 0); extra = vec4(0, 0, 1, 1);
    }

    void main() {
      vec2 cell = vec2(gl_VertexID % grid.x, gl_VertexID / grid.x);
      float r1 = hash(cell + 3.1), r2 = hash(cell + 71.7), r3 = hash(cell + 133.3), r4 = hash(cell + 211.9);
      vec2 home = (cell + 0.5 + (vec2(r1, r2) - 0.5) * 0.8) / vec2(grid);
      vec4 kept = textureLod(memory, home, 0.0);
      if (kept.a < 0.5) { hide(); return; }

      vec4 stuff = ask(matter, matterArea, home), flake;
      float since = q - crumbleTime(home, stuff, flake);
      float age = since / (tail * (0.42 + 0.58 * r3));
      if (age <= 0.0 || age >= 1.0) { hide(); return; }
      vec3 skin = kept.rgb;
      bool isHair = stuff.g > 0.5, isCloth = !isHair && stuff.b > 0.5;

      // Kinds: 0 fine dust, 1 tumbling flake, 2 glowing ember, 3 strand of hair or thread,
      // 4 puff of smoke.
      float threads = (isHair ? 0.42 : isCloth ? 0.07 : 0.0) * strands;
      float flakes = isHair ? 0.03 : isCloth ? 0.20 : 0.10;
      vec2 start = home * vec2(aspect, 1);
      vec2 fromHand = start - hand.xy * vec2(aspect, 1);
      float byHand = exp(-dot(fromHand, fromHand) * 160.0) * hand.z;   // many sparks at the snap
      float kind = r4 > 1.0 - mix(sparks, max(sparks, 0.10) * step(0.001, sparks), byHand) ? 2.0
                 : r4 < threads ? 3.0 : r4 < threads + flakes ? 1.0 : 0.0;
      if (puffs > 0.5) kind = r4 < 0.10 ? 4.0 : 0.0;

      if (kind == 2.0 && age < 0.10) kind = 0.0;   // an ember is a plain speck until it breaks loose

      // At first all specks of a flake ride together; then the flake shatters.
      float turn = (flake.w - 0.5) * 7.0 * age * (isHair ? 0.25 : 1.0);
      vec2 arm = start - flake.xy;
      vec2 p0 = flake.xy + mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * arm;
      float lift = mix(0.75, 1.3, r1) * (kind == 2.0 ? 1.25 : 1.0);
      vec2 moved = vec2(0), speed = vec2(0);
      const int STEPS = 8;
      float dt = since * perQ / float(STEPS);
      for (int i = 0; i < STEPS; i++) {
        float a = age * (float(i) + 0.5) / float(STEPS);
        float apart = smoothstep(0.10, 0.50, a);
        speed = air(mix(flake.xy, start, apart) + moved, a, mix(1.0, lift, apart));
        moved += speed * dt;
      }
      float seconds = since * perQ;
      moved.y += gravity * seconds * seconds * (0.7 + 0.6 * r3);
      if (kind == 2.0) {
        // Sparks shoot out from between the fingers, then slow down in the air.
        float angle = r2 * 6.2832;
        moved += vec2(cos(angle), sin(angle) - 0.35) * byHand * (0.05 + 0.20 * r1) * (1.0 - exp(-5.0 * seconds));
      }
      vec2 at = (p0 + moved) / vec2(aspect, 1);

      float gap = height / float(grid.y);        // distance between specks, in pixels
      float size = kind == 2.0 ? gap * (0.7 + 0.6 * r2)
                 : kind == 1.0 ? gap * (1.6 + (isCloth ? 3.4 : 2.0) * r2 * r2)
                 : kind == 3.0 ? gap * (0.55 + 0.30 * r2)
                 : gap * (0.60 + 0.75 * r2);
      size = mix(gap * 1.75, size, smoothstep(0.10, 0.34, age)) * (1.0 - 0.45 * age);

      if (kind == 4.0) size = gap * mix(3.0, 26.0, sqrt(age)) * (0.5 + 1.0 * r2);

      // Fast specks blur into short streaks, as a real camera would show them.
      float pace = length(speed);
      vec2 way = pace > 0.001 ? speed / pace : vec2(1, 0);
      float loose = smoothstep(0.1, 0.32, age);
      float stretch = 1.0;
      if (kind == 3.0) {
        // Strands start upright, like hair, then bend into the wind.
        way = normalize(mix(vec2((r1 - 0.5) * 0.5, 1.0), way, smoothstep(0.12, 0.65, age)) + 1e-4);
        stretch = 1.0 + (5.0 + 7.0 * r2) * loose;
      } else if (kind == 2.0) {
        stretch = 1.0 + min(pace * height * 0.018 / size, 3.0) * loose;
      } else if (kind == 0.0) {
        stretch = 1.0 + min(pace * height * 0.006 / size, 0.9) * loose;
      }

      // Colours: yours, then charred, then pale ash. Embers cool from white to red.
      float grey = dot(skin, vec3(0.3, 0.59, 0.11));
      vec3 ash = vec3(grey * 0.62 + 0.10) * ashTint;
      skin = mix(skin, grey * charTint * (0.8 + 0.4 * r2), carry * min(0.62 * charAmount, 1.0));
      vec3 c = mix(skin, ash, smoothstep(0.15, 0.9, age) * (0.35 + 0.4 * r3));
      // Only the broken rim of each flake glows, and it cools quickly.
      float rim = 1.0 - smoothstep(0.05, 0.22, flake.z);
      float hot = rim * (1.0 - smoothstep(0.0, 0.16 + 0.25 * r1, age));
      c = mix(c, fire(hot * 0.62), hot * 0.85);
      float glow = hot * 0.25;
      // Styles in which every speck glows or glitters.
      float lit = glowing * smoothstep(0.03, 0.22, age);
      c = mix(c, fire(0.30 + 0.55 * r3 * (1.0 - age * 0.5)), lit);
      glow = max(glow, lit * 0.8);
      c *= 1.0 + twinkle * 1.7 * pow(max(sin(age * 46.0 * (0.4 + r1) + r2 * 40.0), 0.0), 14.0);
      // Loose flakes flash light and dark as they tumble.
      float tumble = 0.62 + 0.6 * abs(sin(age * (9.0 + 14.0 * r1) + r2 * 6.28));
      if (kind == 1.0) c *= mix(1.0, tumble, smoothstep(0.12, 0.36, age));
      float solid = 1.0 - smoothstep(0.45 + 0.3 * r1, 1.0, age);
      if (kind == 2.0) {
        float flicker = 0.75 + 0.25 * sin(age * 60.0 * (0.5 + r1) + r2 * 6.28);
        c = fire((1.0 - age * 0.8) * flicker);
        glow = 1.0;
        solid *= flicker;
        size *= 5.0;                             // room for the halo
      }

      float softness = 1.0;
      if (puffs > 0.5) {
        // The grains dissolve early and leave only the soft smoke.
        solid = kind == 4.0 ? 0.30 * smoothstep(0.0, 0.10, age) * (1.0 - age) : 1.0 - smoothstep(0.06, 0.34, age);
        if (kind == 4.0) { c = mix(skin, ash, age); glow = 0.0; softness = size * 0.35; }
      }
      // A few flakes drift close to the camera: bigger, and out of focus.
      float close = kind == 1.0 ? smoothstep(0.93, 1.0, r1) * smoothstep(0.2, 0.7, age) : 0.0;
      size *= 1.0 + 2.6 * close;
      solid *= 1.0 - 0.55 * close;
      softness += size * 0.45 * close;
      // Specks thinner than a pixel stay one pixel wide but become fainter.
      if (size < 1.0) { solid *= kind == 3.0 ? size : size * size; size = 1.0; }

      gl_Position = vec4(at.x * 2.0 - 1.0, 1.0 - at.y * 2.0, 0, 1);
      gl_PointSize = size * stretch + softness * 2.0;
      tint = vec4(c, solid);
      look = vec4(way, stretch, kind);
      extra = vec4(glow, r2 + age * 2.0 * (r1 - 0.5), size, softness);
    }`;

  const DUST_DRAW = HEAD + `
    flat in vec4 tint;
    flat in vec4 look;
    flat in vec4 extra;
    out vec4 color;
    void main() {
      // Work in pixels, so edges are exactly as soft as they should be.
      float reach = extra.z * look.z * 0.5 + extra.w;
      vec2 p = (gl_PointCoord * 2.0 - 1.0) * reach;
      // Turn so that x points along the speck.
      p = vec2(dot(p, look.xy), dot(p, vec2(-look.y, look.x)));
      float radius = extra.z * 0.5, shape;
      if (look.w == 3.0) {
        // A strand: slightly bent, and tapering towards both ends.
        float along = p.x / (radius * look.z);
        p.y += (along * along - 0.4) * radius * look.z * 0.22 * (extra.y - 0.5);
        shape = clamp(radius * (1.0 - 0.7 * along * along) - abs(p.y) + 0.5, 0.0, 1.0) * step(abs(along), 1.0);
      } else if (look.w == 4.0) {
        float r = min(length(p) / (radius + extra.w), 1.0);
        shape = (1.0 - r * r) * (1.0 - r * r) * (1.0 - r);
      } else {
        p.x /= look.z;
        float r = length(p);
        if (look.w == 2.0) {
          r /= radius;
          shape = exp(-r * r * 22.0) + exp(-r * r * 4.5) * 0.20 * (1.0 - smoothstep(0.7, 1.0, r));
        } else {
          if (look.w == 1.0) {
            float a = atan(p.y, p.x) + extra.y * 12.0;
            radius *= 0.84 + 0.14 * sin(a * 3.0 + extra.y * 40.0) + 0.10 * sin(a * 5.0 + 1.7);
          }
          shape = clamp((radius - r) / extra.w + 0.5, 0.0, 1.0);
        }
      }
      float solid = tint.a * min(shape, 1.0);
      // Glowing specks add light. Plain ones cover what is behind them.
      color = vec4(tint.rgb * solid, solid * (1.0 - extra.x));
    }`;

  return { FULL_PICTURE, MEMORY, SIGNAL, PICTURE, DUST_MOVE, DUST_DRAW };
})();
