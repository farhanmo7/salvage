-- Rules and tuning, carried over from the browser version. Distances are in studs.
local Config = {}

Config.QUEUE_TIME = 30 -- from the first player readying up
-- fighters = humans plus bots; trios and squads hold 48 so every team is full
Config.MODES = {
	{ id = "solos", name = "Solos", size = 1, fighters = 50 },
	{ id = "duos", name = "Duos", size = 2, fighters = 50 },
	{ id = "trios", name = "Trios", size = 3, fighters = 48 },
	{ id = "squads", name = "Squads", size = 4, fighters = 48 },
}
Config.END_TIME = 8
Config.PLANE = { height = 500, speed = 130, length = 2400 }
Config.FALL = { dive = 105, diveMove = 75, glide = 28, glideMove = 60, openAt = 110 }
Config.WALK = 16
Config.SPRINT = 25
Config.CROUCH = { speed = 8, drop = 1 } -- drop = how far the body lowers
Config.SLIDE = { from = 42, to = 12, time = 0.85, drop = 1.5, wait = 1.1 }
Config.SLOTS = 5
Config.START_RADIUS = 1000

Config.TIERS = {
	{ name = "Common", color = Color3.fromRGB(176, 170, 158), weight = 45 },
	{ name = "Uncommon", color = Color3.fromRGB(118, 168, 92), weight = 28 },
	{ name = "Rare", color = Color3.fromRGB(82, 140, 200), weight = 15 },
	{ name = "Epic", color = Color3.fromRGB(158, 104, 200), weight = 8 },
	{ name = "Legendary", color = Color3.fromRGB(222, 160, 62), weight = 4 },
}

-- dmg per pellet, rate in seconds between shots, range = full-damage distance, zoom = aim field of view
Config.WEAPONS = {
	pistol = { type = "pistol", name = "Service pistol", dmg = 24, rate = 0.25, mag = 12, spread = 0.012, range = 115, pellets = 1, auto = false, reload = 1.4, zoom = 55, sight = "iron" },
	cannon = { type = "pistol", name = "Hand cannon", dmg = 46, rate = 0.5, mag = 7, spread = 0.008, range = 145, pellets = 1, auto = false, reload = 1.8, zoom = 55, sight = "notch" },
	smg = { type = "smg", name = "Pulse SMG", dmg = 12, rate = 0.075, mag = 30, spread = 0.024, range = 90, pellets = 1, auto = true, reload = 1.8, zoom = 52, sight = "dot" },
	viper = { type = "smg", name = "Viper SMG", dmg = 14, rate = 0.065, mag = 35, spread = 0.02, range = 100, pellets = 1, auto = true, reload = 1.8, zoom = 52, sight = "holo" },
	ar = { type = "ar", name = "Ranger AR", dmg = 20, rate = 0.11, mag = 30, spread = 0.012, range = 200, pellets = 1, auto = true, reload = 2.2, zoom = 45, sight = "chevron" },
	vanguard = { type = "ar", name = "Vanguard AR", dmg = 25, rate = 0.105, mag = 30, spread = 0.009, range = 230, pellets = 1, auto = true, reload = 2.2, zoom = 35, sight = "acog" },
	pump = { type = "shotgun", name = "Pump shotgun", dmg = 10, rate = 0.9, mag = 5, spread = 0.075, range = 40, pellets = 10, auto = false, reload = 2.6, zoom = 58, sight = "ring" },
	tactical = { type = "shotgun", name = "Tactical shotgun", dmg = 8, rate = 0.42, mag = 8, spread = 0.07, range = 43, pellets = 9, auto = false, reload = 2.6, zoom = 58, sight = "delta" },
	sniper = { type = "sniper", name = "Bolt sniper", dmg = 95, rate = 1.2, mag = 5, spread = 0.001, range = 650, pellets = 1, auto = false, reload = 2.8, zoom = 18, sight = "mildot" },
	heavy = { type = "sniper", name = "Heavy sniper", dmg = 135, rate = 1.8, mag = 4, spread = 0.001, range = 800, pellets = 1, auto = false, reload = 3.2, zoom = 14, sight = "range" },
}
-- the second gun of each type only comes in the top two tiers
Config.GUN_TYPES = {
	{ weight = 3, ids = { "pistol", "cannon" } },
	{ weight = 3, ids = { "smg", "viper" } },
	{ weight = 3, ids = { "ar", "vanguard" } },
	{ weight = 2, ids = { "pump", "tactical" } },
	{ weight = 1, ids = { "sniper", "heavy" } },
}

-- hp / sh restored, cap it can heal up to, use time, how many come in one pickup
Config.HEALS = {
	bandage = { name = "Bandage", hp = 15, sh = 0, cap = 75, time = 2, count = 3, stack = 6, tier = 1, weight = 4 },
	medkit = { name = "Medkit", hp = 100, sh = 0, cap = 100, time = 6, count = 1, stack = 2, tier = 2, weight = 1 },
	cell = { name = "Shield cell", hp = 0, sh = 25, cap = 50, time = 1.5, count = 2, stack = 6, tier = 2, weight = 4 },
	canister = { name = "Shield canister", hp = 0, sh = 50, cap = 100, time = 4, count = 1, stack = 3, tier = 3, weight = 2 },
	stim = { name = "Field stim", hp = 25, sh = 25, cap = 100, time = 2, count = 1, stack = 4, tier = 4, weight = 1 },
}

-- wait seconds, shrink seconds, end radius, damage per second outside
Config.ZONE = {
	{ wait = 60, close = 40, radius = 520, dmg = 1 },
	{ wait = 45, close = 35, radius = 290, dmg = 2 },
	{ wait = 40, close = 30, radius = 150, dmg = 4 },
	{ wait = 30, close = 25, radius = 60, dmg = 7 },
	{ wait = 25, close = 30, radius = 0, dmg = 10 },
}

function Config.mode(id)
	for _, m in Config.MODES do
		if m.id == id then
			return m
		end
	end
	return nil
end

function Config.slideSpeed(t: number)
	local s = Config.SLIDE
	return s.from + (s.to - s.from) * math.clamp(t / s.time, 0, 1) ^ 1.5
end

function Config.pick(list, rng: Random)
	local total = 0
	for _, e in list do
		total += e.weight
	end
	local r = rng:NextNumber() * total
	for k, e in list do
		r -= e.weight
		if r < 0 then
			return k, e
		end
	end
	return next(list)
end

function Config.rollWeapon(rng: Random, chest: boolean)
	local tier = Config.pick(Config.TIERS, rng) :: number
	if chest then
		tier = math.min(tier + 1, #Config.TIERS)
	end
	local _, kind = Config.pick(Config.GUN_TYPES, rng)
	local id = kind.ids[if tier >= 4 then 2 else 1]
	return { kind = "weapon", id = id, tier = tier, ammo = Config.WEAPONS[id].mag, count = 1 }
end

function Config.rollHeal(rng: Random)
	local id, h = Config.pick(Config.HEALS, rng)
	return { kind = "heal", id = id, tier = h.tier, ammo = 0, count = h.count }
end

function Config.itemName(item)
	if item.kind == "weapon" then
		return Config.TIERS[item.tier].name .. " " .. Config.WEAPONS[item.id].name
	end
	return Config.HEALS[item.id].name .. (if item.count > 1 then " x" .. item.count else "")
end

-- each rarity step adds 7%; damage falls to half at twice the gun's range
function Config.damage(id: string, tier: number, distance: number, head: boolean)
	local w = Config.WEAPONS[id]
	local falloff = math.clamp(1.5 - 0.5 * distance / w.range, 0.5, 1)
	return math.max(1, math.round(w.dmg * (1 + 0.07 * (tier - 1)) * falloff * (if head then 1.75 else 1)))
end

-- shield soaks first; returns new hp, new shield
function Config.absorb(hp: number, sh: number, dmg: number)
	local soaked = math.min(sh, dmg)
	return math.max(0, hp - (dmg - soaked)), sh - soaked
end

function Config.planeAt(from: Vector3, dir: Vector3, elapsed: number)
	return from + dir * math.min(elapsed * Config.PLANE.speed, Config.PLANE.length)
end

return Config
