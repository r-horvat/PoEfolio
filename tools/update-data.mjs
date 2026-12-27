// Downloads the latest game data and rebuilds the files bundled with the app (src-tauri/data).
// Run it when a game patch changed items or mods. Building or starting the app never does this.
//
//   npm run data              update the data
//   npm run data -- --force   also accept data with far fewer entries than before
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Item bases, uniques, mod texts and icons, exported from the game files. */
const GAME_DATA = 'https://repoe-fork.github.io/poe2/';
/** A copy of the trade site's list of searchable mods, so updating sends no requests to the trade site. */
const TRADE_STATS =
  'https://raw.githubusercontent.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/dev/src/Data/TradeSiteStats.lua';

const OUT_DIR = join(import.meta.dirname, '..', 'src-tauri', 'data');

/** Item classes of the game that players can equip, and what the app calls them. */
const CATEGORIES = {
  Amulet: 'Amulet',
  AssassinCoin: 'Coin',
  Belt: 'Belt',
  'Body Armour': 'Body Armour',
  Boots: 'Boots',
  Bow: 'Bow',
  Buckler: 'Buckler',
  CrestShield: 'CrestShield',
  Crossbow: 'Crossbow',
  Dagger: 'Dagger',
  Flail: 'Flail',
  Focus: 'Focus',
  Gloves: 'Gloves',
  Helmet: 'Helmet',
  Jewel: 'Jewel',
  LifeFlask: 'Life Flask',
  ManaFlask: 'Mana Flask',
  'One Hand Axe': 'One Hand Axe',
  'One Hand Mace': 'One Hand Mace',
  'One Hand Sword': 'One Hand Sword',
  Quiver: 'Quiver',
  Ring: 'Ring',
  Sceptre: 'Sceptre',
  Spear: 'Spear',
  Staff: 'Staff',
  Talisman: 'Talisman',
  Targe: 'Targe',
  TowerShield: 'Shield',
  TrapTool: 'TrapTool',
  'Two Hand Axe': 'Two Hand Axe',
  'Two Hand Mace': 'Two Hand Mace',
  'Two Hand Sword': 'Two Hand Sword',
  UtilityFlask: 'Charm',
  Wand: 'Wand',
  Warstaff: 'Warstaff',
};
const ARMOUR = [
  'Body Armour',
  'Boots',
  'Gloves',
  'Helmet',
  'Focus',
  'Buckler',
  'Shield',
  'Targe',
  'CrestShield',
];
const WEAPONS = [
  'Bow',
  'Crossbow',
  'Dagger',
  'Flail',
  'One Hand Axe',
  'One Hand Mace',
  'One Hand Sword',
  'Sceptre',
  'Spear',
  'Staff',
  'Talisman',
  'TrapTool',
  'Two Hand Axe',
  'Two Hand Mace',
  'Two Hand Sword',
  'Wand',
  'Warstaff',
];
const FLASKS = ['Life Flask', 'Mana Flask'];

/**
 * Different stats can share one text, mostly "local" ones that change the item itself and global ones.
 * These only apply to the given categories (or unique items); the other stat with the text applies everywhere else.
 * The script lists new cases that need a line here.
 */
const ONLY_ON = [
  [/^local_(accuracy|attack_speed|critical|weapon)|^base_all_attributes$/, WEAPONS],
  [/^local_(base_physical|physical|base_evasion|evasion|energy_shield|ward|block)/, ARMOUR],
  [/^local_spirit/, ['Sceptre']],
  [/^local_additional_charm/, ['Belt']],
  [/^local_charm_duration/, ['Charm']],
  [/^local_flask/, FLASKS],
  [/^local_gain_shrine/, ['Two Hand Mace']],
  [/^foci_mod/, ['Focus']],
  [/^staff_mod/, ['Staff']],
  [/^wand_mod/, ['Wand']],
  [/^unique_body_armour/, ['Body Armour']],
  [/^recover_%_maximum_mana_on_kill$/, ['Shield']],
  [/^enemies_in_presence_are_blinded_by_the_wendigo$/, ['Vestige of Darkness']],
];
/** The same for entries that are only known by their trade site ID. */
const ONLY_ON_BY_ID = [
  // On jewels, the name of a keystone means the jewel grants it.
  [/^explicit\.stat_3831171903\|/, ['Jewel']],
  [/^skill\.blink$/, ['Body Armour']],
  [/^skill\.corpse_cloud_triggered$/, ['Boots']],
  [/^skill\.unique_breach_lightning_bolt$/, ['Amulet']],
];

/** Stats that are better when they are lower, by the text of their increased form. */
const LOWER_IS_BETTER = [
  /Attribute Requirements$/,
  /Charges (used|per use)$/,
  /^#% (increased|more) Damage taken/,
  /increased (Duration|Effect|Magnitude|Slowing Potency) of (?!Arcane Surge|Archon).* on you/i,
  /Movement Speed Penalty/,
  /^#% chance to be inflicted with/,
  /^You take #% of damage from Blocked Hits/,
  /^Skills have # seconds to Cooldown$/,
];

const MOD_TYPES = [
  'explicit',
  'implicit',
  'fractured',
  'desecrated',
  'crafted',
  'enchant',
  'rune',
  'skill',
];

/** Mods on radius jewels: the same stat with another one attached. */
const JEWEL_RADIUS = {
  'Notable Passive Skills in Radius also grant ': 'local_jewel_mod_stats_added_to_notable_passives',
  'Small Passive Skills in Radius also grant ': 'local_jewel_mod_stats_added_to_small_passives',
};

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`${url} answered with status ${response.status}`);
  return response.text();
}
const gameData = async (name) => JSON.parse(await download(`${GAME_DATA}${name}.min.json`));

/** "[Attack|Attacks]" is a link in the game: name and shown text. */
const withoutLinks = (text) => text.replace(/\[(?:[^|\]]+\|)?([^\]]+)]/g, '$1');
const normalize = (text) => text.replace(/\s+/g, ' ').trim();

/** MurmurHash2, which the game uses for its IDs. */
function murmur2(data, seed) {
  const m = 0x5bd1e995;
  let hash = seed ^ data.length;
  let at = 0;
  for (; data.length - at >= 4; at += 4) {
    let k = Math.imul(data.readUInt32LE(at), m);
    k = Math.imul(k ^ (k >>> 24), m);
    hash = Math.imul(hash, m) ^ k;
  }
  const rest = data.length - at;
  if (rest) hash = Math.imul(hash ^ data.readUIntLE(at, rest), m);
  hash = Math.imul(hash ^ (hash >>> 13), m);
  return (hash ^ (hash >>> 15)) >>> 0;
}

/** The number in trade site IDs such as "explicit.stat_3299347043", from the game's internal stat names. */
function tradeHash(statNames) {
  const hashes = Buffer.alloc(statNames.length * 4);
  statNames.forEach((name, i) =>
    hashes.writeUInt32LE(murmur2(Buffer.from(name), 0xc58f1a7b), i * 4),
  );
  return murmur2(hashes, 0x02312233);
}

function readTradeStats(lua) {
  const stats = new Map();
  for (const [, id, raw] of lua.matchAll(
    /\["id"] = "([^"]+)",\s*\["text"] = "((?:[^"\\]|\\.)*)"/g,
  )) {
    if (!MOD_TYPES.includes(id.split('.')[0])) continue;
    const text = normalize(
      raw.replaceAll('\\n', ' ').replaceAll('\\"', '"').replaceAll('\\\\', '\\'),
    ).replaceAll('+#', '#');
    stats.set(`${id} ${text}`, [id, text]);
  }
  return [...stats.values()];
}

/** One wording of a stat, e.g. for "increased" and for "reduced". */
function readWording({ string, condition, index_handlers: handlers }, prefix) {
  const text = withoutLinks(string).replace(/\{\d+}/g, '#');
  const { min, max } = condition[0] ?? {};
  return {
    // The app reads a sign as part of the number.
    text: normalize(prefix + text.replace(/^[+-]#/, '#')),
    negative:
      text.startsWith('-#') ||
      handlers.flat().some((h) => h.includes('negate')) ||
      (max < 0 && /\b(reduced|less|slower)\b/.test(text)),
    // The only value this wording is used for, e.g. 1 for "an additional" or 100 for "always".
    fixed: max === undefined || max === min ? min : min === undefined ? max : undefined,
  };
}

function buildStats(translations, tradeStats) {
  const byHash = new Map();
  for (const [id, text] of tradeStats) {
    const [, type, hash] = /^(\w+)\.stat_(\d+)$/.exec(id) ?? [];
    if (!hash) continue;
    const found = byHash.get(+hash) ?? { text, ids: {} };
    found.ids[type] ??= id;
    byHash.set(+hash, found);
  }

  const stats = [];
  for (const { ids: names, English: wordings } of translations) {
    // Mods of maps, and stats without a text, are never on equipment.
    if (names[0].startsWith('map_') || !wordings.length) continue;
    for (const [prefix, extra] of [['', null], ...Object.entries(JEWEL_RADIUS)]) {
      const trade = byHash.get(tradeHash(extra ? [...names, extra] : names));
      if (!trade) continue;
      const read = wordings.map((w) => readWording(w, prefix));
      const numeric = read.some((w) => w.text.includes('#'));
      const siteText = trade.text.replace(/ \((Local|Global)\)$/, '').toLowerCase();
      const siteWording = read.find((w) => w.text.toLowerCase() === siteText);
      const onlyNegative = read.every((w) => w.negative || !w.text.includes('#'));

      const matchers = new Map();
      for (const { text, negative, fixed } of read) {
        if (matchers.has(text)) continue;
        matchers.set(text, {
          text,
          ...(numeric && !text.includes('#') && fixed !== undefined && { value: fixed }),
          ...(negative && !(onlyNegative && siteWording) && { negate: true }),
        });
      }
      let ids = trade.ids;
      let on = ONLY_ON.find(([pattern]) => pattern.test(names[0]))?.[1];
      if (names[0] === 'base_spirit') {
        // Only the rune for body armour uses this one.
        if (!ids.rune) continue;
        ids = { rune: ids.rune };
        on = ['Body Armour'];
      }
      const positive = read.find((w) => !w.negative && w.text.includes('#'))?.text;
      stats.push({
        matchers: [...matchers.values()],
        ids,
        ...(positive && LOWER_IS_BETTER.some((p) => p.test(positive)) && { lowerIsBetter: true }),
        // The site lists it as "reduced", so its numbers have the opposite sign.
        ...(siteWording?.negative && !onlyNegative && { inverted: true }),
        ...(on && { on }),
      });
    }
  }

  for (const [id, text] of tradeStats) {
    const on = ONLY_ON_BY_ID.find(([pattern]) => pattern.test(id))?.[1];
    if (!on) continue;
    const type = id.split('.')[0];
    stats.push({ matchers: [{ text }], ids: { [type]: id }, on });
    const other = tradeStats.find(([i, t]) => type === 'skill' && t === text && i !== id);
    if (other) stats.push({ matchers: [{ text }], ids: { [type]: other[0] } });
  }
  return stats;
}

/** Texts that still lead to several stats. The app then takes the first one. */
function findAmbiguous(stats) {
  const seen = new Map();
  for (const { matchers, ids, on } of stats) {
    if (on || !ids.explicit) continue;
    for (const { text } of matchers) {
      const found = seen.get(text) ?? new Set();
      seen.set(text, found.add(ids.explicit));
    }
  }
  return [...seen].filter(([, ids]) => ids.size > 1);
}

const iconOf = ({ visual_identity: art }) =>
  art?.dds_file && { icon: `${GAME_DATA}${art.dds_file.replace(/\.dds$/, '.png')}` };

/** Prospero's Coins have their own prefixes and suffixes. The game has no item tag for them, so this is one too. */
const COIN = 'assassin_coin';

/** Groups of prefixes and suffixes found on equipment. Those for jewels ("misc") have no tiers. */
const AFFIX_DOMAINS = ['item', 'flask', 'desecrated', 'crafted', 'conquerors', COIN];

/** Prefixes and suffixes with what is needed to work out their tier on an item. */
function buildAffixes(mods) {
  const affixes = Object.entries(mods).filter(
    ([, m]) =>
      ['prefix', 'suffix'].includes(m.generation_type) &&
      AFFIX_DOMAINS.includes(m.domain) &&
      m.text,
  );
  // "FireResist8" is the 8th of its series, some have underscores at the end.
  const series = new Map();
  const seriesOf = (id) => /^(.*?)(\d*)_*$/.exec(id).slice(1);
  for (const [id] of affixes) {
    const [name, number] = seriesOf(id);
    series.set(name, [...(series.get(name) ?? []), +number]);
  }
  return affixes.map(([id, m]) => {
    const [name, number] = seriesOf(id);
    const coin = m.domain === COIN;
    const suffix = m.generation_type === 'suffix';
    // The first tag that the item has decides whether the affix can roll on it. "-" means it cannot.
    const end = m.spawn_weights.findIndex((w) => w.tag === 'default');
    const on = coin
      ? [COIN]
      : m.spawn_weights
          .slice(0, end < 0 ? undefined : end + 1)
          .map((w) => (w.weight > 0 ? '' : '-') + w.tag);
    return {
      id,
      lines: withoutLinks(m.text).split('\n').map(normalize),
      ...(suffix && { suffix: true }),
      family: `${m.type} ${m.domain}`,
      // All coin affixes have the same level. Prefixes are numbered by tier, suffixes have only one tier.
      level: !coin ? m.required_level : suffix ? 1 : +number,
      ...(on.some((tag) => !tag.startsWith('-')) && { on }),
      // For items it cannot normally roll on, e.g. mods from essences.
      seriesTier: 1 + series.get(name).filter((n) => n > +number).length,
    };
  });
}

/** Damage, attack time (ms) and critical hit chance (%) of a weapon without any mods. */
function weaponOf({ implicits, properties }, mods) {
  if (!properties?.attack_time) return undefined;
  // Some bases deal part of their damage as another type. Only hidden mods say so.
  const hidden = new Map();
  for (const { id, max } of implicits.flatMap((i) => mods[i]?.stats ?? [])) {
    const name = /^local_weapon_implicit_hidden_(.+)$/.exec(id)?.[1];
    if (name) hidden.set(name, max);
  }
  const range = [properties.physical_damage_min, properties.physical_damage_max];
  // The game drops the fractions of both parts.
  const share = (percent) => range.map((v) => Math.floor((v * percent) / 100));
  const damage = {};
  let physical = 100;
  for (const type of ['fire', 'cold', 'lightning', 'chaos']) {
    const percent = hidden.get(`%_base_damage_is_${type}`) ?? 0;
    physical -= percent;
    const added = ['minimum', 'maximum'].map((m) => hidden.get(`added_${m}_${type}_damage`) ?? 0);
    const total = share(percent).map((v, i) => v + added[i]);
    if (total[1]) damage[type] = total;
  }
  if (physical > 0) damage.physical = share(physical);
  return {
    attackTime: properties.attack_time,
    critChance: properties.critical_strike_chance / 100,
    damage,
  };
}

function buildItems(bases, uniques, affixes, mods) {
  const affixTags = new Set(affixes.flatMap((a) => a.on ?? []).map((tag) => tag.replace(/^-/, '')));
  const items = new Map();
  /** By name, the icons of all released bases that share it. */
  const icons = new Map();
  for (const [id, base] of Object.entries(bases)) {
    const category = CATEGORIES[base.item_class];
    const released = base.release_state === 'released';
    if (!category || base.release_state === 'unreleased' || base.name.startsWith('[DNT')) continue;
    const { icon } = iconOf(base) ?? {};
    if (released && icon) icons.set(base.name, { ...icons.get(base.name), [id]: icon });
    // Some names exist twice. The released item wins over leftovers.
    if (items.has(base.name) && !released) continue;
    const weapon = weaponOf(base, mods);
    items.set(base.name, {
      name: base.name,
      category,
      size: [base.inventory_width, base.inventory_height],
      tags: [...base.tags, ...(category === 'Coin' ? [COIN] : [])].filter((tag) =>
        affixTags.has(tag),
      ),
      ...(weapon && { weapon }),
      ...iconOf(base),
    });
  }
  for (const [name, byId] of icons) {
    if (new Set(Object.values(byId)).size > 1) items.get(name).icons = byId;
  }
  const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  return [
    ...[...items.values()].sort(byName),
    ...Object.values(uniques)
      .filter((u) => !u.is_alternate_art)
      .map((u) => ({ name: u.name, unique: true, ...iconOf(u) }))
      .sort(byName),
  ];
}

/** Names and icons of everything that fits into sockets: runes, soul cores, idols and so on. */
const buildSocketables = (bases) =>
  Object.values(bases)
    .filter((b) => b.item_class === 'SoulCore' && b.release_state === 'released' && iconOf(b))
    .map((b) => [b.name, iconOf(b).icon])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

/** ID, name and icon of the rare support gems that are worth pricing. */
const buildLineageGems = (gems, bases) =>
  Object.entries(gems)
    .filter(([id, { is_lineage, base_item: gem }]) => {
      // Gems that were never finished are marked as "do not translate".
      const finished = gem?.release_state === 'released' && !gem.display_name.startsWith('[DNT');
      return is_lineage && finished && iconOf(bases[id] ?? {});
    })
    .map(([id, { base_item: gem }]) => [id, gem.display_name, iconOf(bases[id]).icon])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

/** One entry per line keeps diffs readable. */
const format = (rows) => `[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]\n`;

const force = process.argv.includes('--force');
console.log('Downloading game data');
const [version, bases, uniques, mods, gems, translations, lua] = await Promise.all([
  download(`${GAME_DATA}version.txt`),
  gameData('base_items'),
  gameData('uniques'),
  gameData('mods'),
  gameData('skill_gems'),
  gameData('stat_translations/stat_descriptions'),
  download(TRADE_STATS),
]);
const tradeStats = readTradeStats(lua);
const stats = buildStats(translations, tradeStats);
const affixes = buildAffixes(mods);
const files = {
  'affixes.json': affixes,
  'items.json': buildItems(bases, uniques, affixes, mods),
  'lineage-gems.json': buildLineageGems(gems, bases),
  'socketables.json': buildSocketables(bases),
  'stats.json': stats,
  'trade-stats.json': tradeStats,
};

// Check everything before writing anything, so a broken download cannot leave a mix behind.
const changes = Object.entries(files).map(([name, rows]) => {
  const path = join(OUT_DIR, name);
  const old = existsSync(path) ? readFileSync(path, 'utf8').replaceAll('\r\n', '\n') : '[]';
  const oldCount = JSON.parse(old).length;
  if (rows.length < oldCount * 0.9 && !force) {
    throw new Error(
      `${name} would shrink from ${oldCount} to ${rows.length} entries. ` +
        'The source has probably changed. If this is right, run again with --force.',
    );
  }
  const text = format(rows);
  return { name, path, text, changed: text !== old, count: rows.length, oldCount };
});
for (const { name, path, text, changed, count, oldCount } of changes) {
  if (changed) writeFileSync(path, text);
  console.log(`${name}: ${count} entries (was ${oldCount}), ${changed ? 'updated' : 'unchanged'}`);
}
const ambiguous = findAmbiguous(stats);
if (ambiguous.length) {
  console.log('\nTexts that belong to several stats. Equipment mods need a line in ONLY_ON:');
  for (const [text, ids] of ambiguous) console.log(`  ${text}: ${[...ids].join(', ')}`);
}
console.log(
  changes.some((c) => c.changed)
    ? `\nData updated to game version ${version.trim()}. Run the tests, then review the diff.`
    : `\nThe data is already up to date (game version ${version.trim()}).`,
);
