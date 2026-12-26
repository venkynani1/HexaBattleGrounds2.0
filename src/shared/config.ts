import { z } from 'zod';

const int = (min: number, max: number, value: number) => z.number().int().min(min).max(max).default(value);

/** Host-configurable rules. Every value is bounded so a typo cannot break a live event. */
export const GameConfigSchema = z
  .object({
    /** Practice relaxes the 60/75/90-minute and 5–7-minute limits, and is labelled on every screen. */
    practice: z.boolean().default(false),
    durationMin: int(3, 90, 75),
    deploymentSec: int(5, 420, 360),
    allowIncompleteSquads: z.boolean().default(false),
    lateJoin: z.boolean().default(true),

    /**
     * The live location game: everyone's position is on the map, QR spots are not, being outside the zone costs
     * health, and only squads with a scanned pass play the final challenge.
     */
    hunt: z.boolean().default(true),
    /** Players must share their location to get ready and to scan. The Game Master can excuse individuals. */
    locationRequired: z.boolean().default(true),
    /** How many different QR codes a squad must solve to earn the pass. */
    passQrs: int(1, 30, 7),
    /** Health lost outside the zone, how often, and how long after the zone has closed it starts. */
    zoneDamage: int(0, 50, 5),
    zoneEverySec: int(10, 300, 30),
    zoneGraceSec: int(0, 600, 60),
    /** How far the safe circle reaches at the start, in metres, until the game knows where every station is. */
    zoneRadiusM: int(60, 2000, 300),
    /** A phone's last position is forgotten after this long without a new one, whatever the reason. */
    gpsKeepSec: int(30, 600, 120),
    /** Rivals' positions are rounded to squares this wide, in metres. 0 shows them as exactly as phones report them. */
    rivalGridM: int(0, 100, 10),
    /** How often phones get the others' positions and the scores. Slower saves mobile data and hosting allowance. */
    mapEverySec: int(2, 30, 3),
    /** Lets a squad that can no longer reach enough QR codes make up the missing ones with catch-up challenges. */
    catchUp: z.boolean().default(true),
    /** Offers squads without a pass one optional side mission during the final challenge. */
    sideMission: z.boolean().default(true),
    /** Time to gather at the Core and have passes scanned before the final challenge starts for everyone at once. */
    gatherSec: int(0, 900, 180),

    /** The Boss can shoot target badges with the camera. Off: health is lost only outside the zone and in failed challenges. */
    shooter: z.boolean().default(false),

    /** A squad gets the challenges at a station one at a time, with this wait after each one, solved or failed. */
    challengeCooldownSec: int(0, 1800, 180),

    /** Time limits for Hard, Expert and Insane challenges, in seconds. 0 uses each challenge's own. A mission's own limit always wins. */
    levelLimitSec: z.tuple([z.number().int().min(0).max(1800), z.number().int().min(0).max(1800), z.number().int().min(0).max(1800)]).default([0, 0, 0]),
    /** A challenge only starts if its whole time limit and this much walking time fit in before its station closes. */
    walkBufferSec: int(0, 600, 30),
    /** What the pass preview and the courier check count as a normal walk between two stations. */
    walkSec: int(0, 900, 90),
    /** Writes the squad's name across its challenges, which makes shared screenshots easy to trace. */
    watermark: z.boolean().default(false),

    /** People who may be at one station at a time, unless the station has a number of its own on the campus map. */
    stationCapacity: int(4, 400, 16),
    /** `block` turns squads away from a full station. `warn` only tells them and the Game Master. */
    crowdRule: z.enum(['warn', 'block']).default('warn'),
    /** Squads may be sent to their spawns in this many groups, one after the other. Each group gets the full deployment time. */
    spawnWaves: int(1, 4, 1),

    /** Health lost by the whole squad when a challenge fails, and by the person who enters a wrong answer. */
    failDamage: int(0, 100, 20),
    wrongDamage: int(0, 50, 5),

    maxHp: int(50, 200, 100),
    ammo: int(1, 30, 8),
    reloadSec: int(1, 15, 4),
    fireCooldownSec: int(1, 10, 2),
    damage: int(5, 100, 25),
    recoverySec: int(10, 180, 45),
    recoveryHp: int(10, 200, 50),
    healAmount: int(5, 100, 50),
    healCooldownSec: int(5, 180, 45),
    reviveCooldownSec: int(5, 180, 30),
    /** The Clutch's recovery mission: health for each squad member at the station, and the wait before the next one. */
    supportHeal: int(5, 100, 30),
    supportCooldownSec: int(30, 900, 240),
    /** The wait between The Hacker's lock overrides. */
    overrideCooldownSec: int(30, 900, 120),
    protectionSec: int(0, 60, 10),

    /** How long one check-in proves that a player is at a station. */
    presenceSec: int(60, 900, 300),
    /** Minimum gap between check-ins at two different stations. Removes any reason to run. */
    minTravelSec: int(0, 300, 30),
    badgeMode: z.enum(['both', 'printed', 'live']).default('both'),
    badgeRotationSec: int(10, 60, 15),

    /** Percentages of play time at which each ring closes, and the notice given beforehand. */
    ringPercents: z.array(z.number().int().min(5).max(95)).max(4).default([40, 60]),
    ringWarningSec: int(5, 600, 300),
    finalePercent: int(50, 95, 80),
    finaleMinPresent: int(1, 4, 3),
    syncWindowSec: int(5, 60, 15),

    eventEverySec: int(30, 1800, 480),
    eventLengthSec: int(20, 900, 240),
    supplyClaims: int(1, 10, 3),
    /** Also starts golden codes, squad syncs, landmarks, transmissions and control zones by itself. Photo events are always started by hand. */
    surpriseEvents: z.boolean().default(false),
    /** How long a squad has to hold a control zone. */
    holdSec: int(20, 900, 120),
    /** Two squad mates at a station can help a knocked-out one up. */
    helpUp: z.boolean().default(true),

    /** Added to the LinkedIn post that players can share afterwards: people to tag, pages and hashtags. */
    postTags: z.string().trim().max(400).default(''),

    points: z
      .object({
        deployment: int(0, 500, 25),
        checkIn: int(0, 500, 10),
        knockout: int(0, 500, 20),
        supply: int(0, 500, 40),
        broadcast: int(0, 500, 60),
        /** What The Boss pays, from the squad's score, for one hint. */
        hint: int(0, 500, 30),
        /** For squads without a pass, during the final. Worth much less than the final itself. */
        side: int(0, 500, 100),
        events: z.object({ photo: int(0, 1000, 150), golden: int(0, 1000, 250), sync: int(0, 1000, 200), landmark: int(0, 1000, 100), transmission: int(0, 1000, 120), control: int(0, 1000, 200) }).prefault({}),
        coreFirst: int(0, 2000, 500),
        coreStep: int(0, 500, 50),
        coreMinimum: int(0, 2000, 200),
      })
      .prefault({}),
  })
  .superRefine((c, ctx) => {
    const fail = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
    if (!c.practice) {
      if (![60, 75, 90].includes(c.durationMin)) fail('durationMin', 'A full match lasts 60, 75 or 90 minutes');
      if (c.deploymentSec < 300) fail('deploymentSec', 'Deployment lasts 5 to 7 minutes');
      if (c.allowIncompleteSquads) fail('allowIncompleteSquads', 'Incomplete squads are for practice only');
    }
    if (c.recoveryHp > c.maxHp) fail('recoveryHp', 'Recovery health cannot exceed full health');
    const rising = c.ringPercents.every((p, i) => i === 0 || p > c.ringPercents[i - 1]!);
    if (!rising) fail('ringPercents', 'Ring times must increase');
    if (c.ringPercents.some((p) => p >= c.finalePercent)) fail('ringPercents', 'Rings must close before the finale');
  });

export type GameConfig = z.infer<typeof GameConfigSchema>;
export type GameConfigInput = z.input<typeof GameConfigSchema>;

export const defaultConfig = (): GameConfig => GameConfigSchema.parse({});

export const practiceConfig = (): GameConfig =>
  GameConfigSchema.parse({
    practice: true,
    durationMin: 15,
    deploymentSec: 60,
    allowIncompleteSquads: true,
    minTravelSec: 5,
    ringWarningSec: 60,
    eventEverySec: 150,
    eventLengthSec: 90,
    gatherSec: 45,
    challengeCooldownSec: 20,
    levelLimitSec: [150, 150, 150],
    walkBufferSec: 10,
    walkSec: 20,
  });

/** The rules for the full event on the Siruseri campus. The camera shooter stays off until the Game Master turns it on. */
export const siruseriConfig = (): GameConfig =>
  GameConfigSchema.parse({
    durationMin: 75, deploymentSec: 360, passQrs: 7, challengeCooldownSec: 180, levelLimitSec: [180, 240, 300], shooter: false, surpriseEvents: true,
  });

/**
 * The same event with about half the traffic, for free hosting plans and small data plans: the map moves every ten
 * seconds instead of three. Emergency stops, challenges and scores of your own squad are as quick as ever.
 */
export const lowCostConfig = (): GameConfig => GameConfigSchema.parse({ ...siruseriConfig(), mapEverySec: 10 });
