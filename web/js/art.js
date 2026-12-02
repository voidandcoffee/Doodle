/**
 * Custom hand-drawn pastel SVG avatars, animated logo, and notebook sticker doodles.
 */

export const AVATAR_META = {
  cat: { label: "Mochi Cat", bg: "#FCE2E8" },
  frog: { label: "Puddle Frog", bg: "#DCECD9" },
  ghost: { label: "Bloop Ghost", bg: "#EAE2F8" },
  bunny: { label: "Clover Bunny", bg: "#FFE9DA" },
  bear: { label: "Honey Bear", bg: "#FDF2BF" },
  duck: { label: "Butter Duck", bg: "#FDF2BF" },
  mushroom: { label: "Toadstool Pal", bg: "#FCE2E8" },
  cloud: { label: "Fluffy Cloud", bg: "#E3EEF9" },
  fox: { label: "Peach Fox", bg: "#FFE9DA" },
  axolotl: { label: "Pink Axolotl", bg: "#FCE2E8" },
  panda: { label: "Sprout Panda", bg: "#DCECD9" },
  chick: { label: "Sunny Chick", bg: "#FDF2BF" },
};

export function renderAvatarSvg(id, size = 48) {
  const meta = AVATAR_META[id] || AVATAR_META.cat;
  const faces = {
    cat: `
      <path d="M18 26 L15 12 L27 20 Q32 18 37 20 L49 12 L46 26 Q51 34 48 43 Q43 51 32 51 Q21 51 16 43 Q13 34 18 26 Z" fill="#FFF8F0" stroke="#4D4157" stroke-width="2.4" stroke-linejoin="round"/>
      <path d="M19 22 L17.5 15.5 L24 20" fill="#F6B5C6"/>
      <path d="M45 22 L46.5 15.5 L40 20" fill="#F6B5C6"/>
      <circle cx="25.5" cy="34" r="2.3" fill="#4D4157"/><circle cx="38.5" cy="34" r="2.3" fill="#4D4157"/>
      <ellipse cx="21" cy="38" rx="3" ry="1.8" fill="#F6A6B8" opacity="0.75"/><ellipse cx="43" cy="38" rx="3" ry="1.8" fill="#F6A6B8" opacity="0.75"/>
      <path d="M29.5 38 Q32 41 34.5 38" fill="none" stroke="#4D4157" stroke-width="2" stroke-linecap="round"/>
      <path d="M13 35 L19 36 M13 39 L19 39 M51 35 L45 36 M51 39 L45 39" stroke="#4D4157" stroke-width="1.6" stroke-linecap="round"/>
    `,
    frog: `
      <circle cx="22" cy="22" r="6.5" fill="#B5DAB2" stroke="#4D4157" stroke-width="2.3"/>
      <circle cx="42" cy="22" r="6.5" fill="#B5DAB2" stroke="#4D4157" stroke-width="2.3"/>
      <ellipse cx="32" cy="37" rx="18" ry="14" fill="#B5DAB2" stroke="#4D4157" stroke-width="2.3"/>
      <circle cx="22" cy="22" r="2.4" fill="#4D4157"/><circle cx="42" cy="22" r="2.4" fill="#4D4157"/>
      <ellipse cx="21" cy="37" rx="3.4" ry="2" fill="#F6A6B8" opacity="0.8"/><ellipse cx="43" cy="37" rx="3.4" ry="2" fill="#F6A6B8" opacity="0.8"/>
      <path d="M25 38 Q32 43 39 38" fill="none" stroke="#4D4157" stroke-width="2.2" stroke-linecap="round"/>
    `,
    ghost: `
      <path d="M17 48 L17 29 Q17 14 32 14 Q47 14 47 29 L47 48 L41 44 L36 49 L32 44 L28 49 L23 44 Z" fill="#FFFFFF" stroke="#4D4157" stroke-width="2.3" stroke-linejoin="round"/>
      <circle cx="26" cy="29" r="2.4" fill="#4D4157"/><circle cx="38" cy="29" r="2.4" fill="#4D4157"/>
      <ellipse cx="21.5" cy="33.5" rx="2.8" ry="1.7" fill="#F6A6B8" opacity="0.8"/><ellipse cx="42.5" cy="33.5" rx="2.8" ry="1.7" fill="#F6A6B8" opacity="0.8"/>
      <ellipse cx="32" cy="35" rx="2.2" ry="2.8" fill="#D87C95"/>
    `,
    bunny: `
      <ellipse cx="24" cy="18" rx="4.5" ry="11" transform="rotate(-8 24 18)" fill="#FFFDF9" stroke="#4D4157" stroke-width="2.2"/>
      <ellipse cx="40" cy="18" rx="4.5" ry="11" transform="rotate(8 40 18)" fill="#FFFDF9" stroke="#4D4157" stroke-width="2.2"/>
      <ellipse cx="24" cy="18" rx="2" ry="6.5" transform="rotate(-8 24 18)" fill="#F6B5C6"/>
      <ellipse cx="40" cy="18" rx="2" ry="6.5" transform="rotate(8 40 18)" fill="#F6B5C6"/>
      <ellipse cx="32" cy="38" rx="16" ry="13.5" fill="#FFFDF9" stroke="#4D4157" stroke-width="2.3"/>
      <circle cx="26" cy="36" r="2.2" fill="#4D4157"/><circle cx="38" cy="36" r="2.2" fill="#4D4157"/>
      <ellipse cx="21.5" cy="40" rx="2.8" ry="1.7" fill="#F6A6B8" opacity="0.8"/><ellipse cx="42.5" cy="40" rx="2.8" ry="1.7" fill="#F6A6B8" opacity="0.8"/>
      <path d="M30 40 Q32 42.5 34 40" fill="none" stroke="#4D4157" stroke-width="2" stroke-linecap="round"/>
    `,
    bear: `
      <circle cx="18" cy="22" r="6" fill="#E8C29B" stroke="#4D4157" stroke-width="2.3"/>
      <circle cx="46" cy="22" r="6" fill="#E8C29B" stroke="#4D4157" stroke-width="2.3"/>
      <circle cx="32" cy="35" r="16" fill="#E8C29B" stroke="#4D4157" stroke-width="2.3"/>
      <ellipse cx="32" cy="39" rx="6.5" ry="5" fill="#FFF4E6"/>
      <circle cx="25.5" cy="32.5" r="2.2" fill="#4D4157"/><circle cx="38.5" cy="32.5" r="2.2" fill="#4D4157"/>
      <ellipse cx="32" cy="37.5" rx="2.4" ry="1.7" fill="#4D4157"/>
      <path d="M29.5 40.5 Q32 42.5 34.5 40.5" fill="none" stroke="#4D4157" stroke-width="1.9" stroke-linecap="round"/>
    `,
    duck: `
      <circle cx="32" cy="35" r="16" fill="#FFE680" stroke="#4D4157" stroke-width="2.3"/>
      <path d="M30 19 Q32 13 36 18" fill="none" stroke="#4D4157" stroke-width="2.2" stroke-linecap="round"/>
      <circle cx="25.5" cy="32" r="2.2" fill="#4D4157"/><circle cx="38.5" cy="32" r="2.2" fill="#4D4157"/>
      <ellipse cx="21" cy="36" rx="2.8" ry="1.7" fill="#F4A07B" opacity="0.75"/><ellipse cx="43" cy="36" rx="2.8" ry="1.7" fill="#F4A07B" opacity="0.75"/>
      <ellipse cx="32" cy="37.5" rx="5.5" ry="3.2" fill="#F8AE6B" stroke="#4D4157" stroke-width="1.9"/>
    `,
    mushroom: `
      <path d="M24 34 L24 47 Q24 50 32 50 Q40 50 40 47 L40 34 Z" fill="#FFF6EA" stroke="#4D4157" stroke-width="2.2"/>
      <path d="M13 35 Q13 15 32 15 Q51 15 51 35 Q41 37 32 37 Q23 37 13 35 Z" fill="#F29CB4" stroke="#4D4157" stroke-width="2.3" stroke-linejoin="round"/>
      <circle cx="23" cy="25" r="3" fill="#FFFDF9"/><circle cx="38" cy="22" r="2.4" fill="#FFFDF9"/><circle cx="42" cy="30" r="2" fill="#FFFDF9"/>
      <circle cx="28" cy="41" r="1.8" fill="#4D4157"/><circle cx="36" cy="41" r="1.8" fill="#4D4157"/>
      <path d="M30.5 44 Q32 46 33.5 44" fill="none" stroke="#4D4157" stroke-width="1.8" stroke-linecap="round"/>
    `,
    cloud: `
      <path d="M19 44 Q12 44 12 37 Q12 31 18 30 Q19 20 29 20 Q36 20 40 25 Q49 25 51 33 Q52 44 43 44 Z" fill="#FFFFFF" stroke="#4D4157" stroke-width="2.3" stroke-linejoin="round"/>
      <circle cx="26" cy="34" r="2.1" fill="#4D4157"/><circle cx="37" cy="34" r="2.1" fill="#4D4157"/>
      <ellipse cx="21.5" cy="37.5" rx="2.6" ry="1.6" fill="#F6A6B8" opacity="0.8"/><ellipse cx="41.5" cy="37.5" rx="2.6" ry="1.6" fill="#F6A6B8" opacity="0.8"/>
      <path d="M29.5 37.5 Q31.5 39.8 33.5 37.5" fill="none" stroke="#4D4157" stroke-width="1.9" stroke-linecap="round"/>
    `,
    fox: `
      <path d="M17 26 L15 12 L27 20 L37 20 L49 12 L47 26 Q50 37 32 49 Q14 37 17 26 Z" fill="#F6AE84" stroke="#4D4157" stroke-width="2.3" stroke-linejoin="round"/>
      <path d="M17 34 Q24 38 32 49 Q20 44 17 34 Z" fill="#FFFDF9"/><path d="M47 34 Q40 38 32 49 Q44 44 47 34 Z" fill="#FFFDF9"/>
      <circle cx="25.5" cy="32" r="2.2" fill="#4D4157"/><circle cx="38.5" cy="32" r="2.2" fill="#4D4157"/>
      <circle cx="32" cy="39" r="2.2" fill="#4D4157"/>
    `,
    axolotl: `
      <path d="M14 27 L8 23 M13 32 L7 32 M14 37 L9 41 M50 27 L56 23 M51 32 L57 32 M50 37 L55 41" stroke="#EA8EA9" stroke-width="3.2" stroke-linecap="round"/>
      <ellipse cx="32" cy="35" rx="17" ry="13.5" fill="#FBD1DF" stroke="#4D4157" stroke-width="2.3"/>
      <circle cx="25" cy="33" r="2.2" fill="#4D4157"/><circle cx="39" cy="33" r="2.2" fill="#4D4157"/>
      <path d="M27.5 38 Q32 41.5 36.5 38" fill="none" stroke="#4D4157" stroke-width="2" stroke-linecap="round"/>
    `,
    panda: `
      <circle cx="19" cy="21" r="5.5" fill="#4D4157"/><circle cx="45" cy="21" r="5.5" fill="#4D4157"/>
      <circle cx="32" cy="35" r="16" fill="#FFFFFF" stroke="#4D4157" stroke-width="2.3"/>
      <ellipse cx="24.5" cy="33" rx="4.5" ry="3.8" transform="rotate(-15 24.5 33)" fill="#4D4157"/>
      <ellipse cx="39.5" cy="33" rx="4.5" ry="3.8" transform="rotate(15 39.5 33)" fill="#4D4157"/>
      <circle cx="25" cy="32.5" r="1.4" fill="#FFFFFF"/><circle cx="39" cy="32.5" r="1.4" fill="#FFFFFF"/>
      <ellipse cx="32" cy="38" rx="2.3" ry="1.6" fill="#4D4157"/>
      <path d="M29.5 41 Q32 43 34.5 41" fill="none" stroke="#4D4157" stroke-width="1.8" stroke-linecap="round"/>
    `,
    chick: `
      <ellipse cx="32" cy="36" rx="15.5" ry="14" fill="#FFF099" stroke="#4D4157" stroke-width="2.3"/>
      <path d="M29 22 Q32 16 35 22" fill="#FFF099" stroke="#4D4157" stroke-width="2" stroke-linecap="round"/>
      <circle cx="26" cy="34" r="2.2" fill="#4D4157"/><circle cx="38" cy="34" r="2.2" fill="#4D4157"/>
      <polygon points="30,37 34,37 32,41" fill="#F59B6C" stroke="#4D4157" stroke-width="1.6" stroke-linejoin="round"/>
      <ellipse cx="21" cy="38" rx="2.6" ry="1.6" fill="#F6A6B8" opacity="0.8"/><ellipse cx="43" cy="38" rx="2.6" ry="1.6" fill="#F6A6B8" opacity="0.8"/>
    `,
  };

  return `
    <svg width="${size}" height="${size}" viewBox="0 0 64 64" class="avatar-svg" aria-hidden="true">
      <circle cx="32" cy="32" r="30" fill="${meta.bg}" stroke="#E5D9CC" stroke-width="2"/>
      ${faces[id] || faces.cat}
    </svg>
  `;
}

export function renderLogoSvg(size = 76) {
  return `
    <svg width="${size}" height="${size}" viewBox="0 0 96 96" class="logo-svg" aria-hidden="true">
      <circle cx="48" cy="52" r="32" fill="#FDF2BF" stroke="#4D4157" stroke-width="3"/>
      <circle cx="38" cy="47" r="3.2" fill="#4D4157"/>
      <circle cx="58" cy="47" r="3.2" fill="#4D4157"/>
      <ellipse cx="32" cy="54" rx="4.2" ry="2.4" fill="#F4A0B6" opacity="0.8"/>
      <ellipse cx="64" cy="54" rx="4.2" ry="2.4" fill="#F4A0B6" opacity="0.8"/>
      <path d="M39 58 Q48 67 57 58" fill="none" stroke="#4D4157" stroke-width="3" stroke-linecap="round" class="logo-smile"/>
      <!-- Tiny animated pencil drawing the smile -->
      <g class="logo-pencil">
        <g transform="translate(57, 26) rotate(35)">
          <rect x="-5" y="-14" width="10" height="22" rx="3" fill="#F7B3C6" stroke="#4D4157" stroke-width="2.4"/>
          <rect x="-5" y="-14" width="10" height="6" rx="2" fill="#EAE2F8" stroke="#4D4157" stroke-width="2.4"/>
          <polygon points="-5,8 5,8 0,18" fill="#FFE6C7" stroke="#4D4157" stroke-width="2.4" stroke-linejoin="round"/>
          <polygon points="-1.8,14 1.8,14 0,18" fill="#4D4157"/>
        </g>
      </g>
      <path d="M16 24 L18 18 L20 24 L26 26 L20 28 L18 34 L16 28 L10 26 Z" fill="#C9B8EE"/>
      <circle cx="81" cy="68" r="3.5" fill="#A8CBA6"/>
    </svg>
  `;
}

export function renderCrownSvg(size = 18) {
  return `
    <svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 18 L5 8 L9.5 13 L12 6 L14.5 13 L19 8 L21 18 Z" fill="#F6D569" stroke="#4D4157" stroke-width="1.8" stroke-linejoin="round"/>
      <rect x="4" y="18" width="16" height="3" rx="1.5" fill="#F6D569" stroke="#4D4157" stroke-width="1.6"/>
    </svg>
  `;
}

export function renderPencilBadgeSvg(size = 18) {
  return `
    <svg width="${size}" height="${size}" viewBox="0 0 24 24" class="pencil-wiggle" aria-hidden="true">
      <g transform="rotate(35 12 12)">
        <rect x="9" y="4" width="6" height="12" rx="1.5" fill="#F4A8BD" stroke="#4D4157" stroke-width="1.7"/>
        <polygon points="9,16 15,16 12,21" fill="#FFE6C7" stroke="#4D4157" stroke-width="1.7" stroke-linejoin="round"/>
      </g>
    </svg>
  `;
}

export function renderFrogStickerSvg(size = 44) {
  return `
    <svg width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="22" cy="22" r="6.5" fill="#B5DAB2" stroke="#4D4157" stroke-width="2.2"/>
      <circle cx="42" cy="22" r="6.5" fill="#B5DAB2" stroke="#4D4157" stroke-width="2.2"/>
      <ellipse cx="32" cy="38" rx="17" ry="13" fill="#B5DAB2" stroke="#4D4157" stroke-width="2.2"/>
      <circle cx="22" cy="22" r="2.2" fill="#4D4157"/><circle cx="42" cy="22" r="2.2" fill="#4D4157"/>
      <path d="M27 39 Q32 36 37 39" fill="none" stroke="#4D4157" stroke-width="2.2" stroke-linecap="round"/>
      <text x="48" y="18" font-size="14" font-weight="800" fill="#9E88D4">?</text>
    </svg>
  `;
}

export const REACTION_STICKERS = {
  heart: { label: "Heart", emoji: "💖" },
  laugh: { label: "Haha", emoji: "😂" },
  shocked: { label: "Whoa", emoji: "😮" },
  thumbsup: { label: "Nice!", emoji: "👍" },
  sparkle: { label: "Art!", emoji: "✨" },
};
