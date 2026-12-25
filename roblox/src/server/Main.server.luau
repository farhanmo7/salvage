-- Match flow, damage, loot, zone. The server owns health, inventory and every hit.
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")
local TeleportService = game:GetService("TeleportService")

local Config = require(ReplicatedStorage.Shared.Config)
local Guns = require(ReplicatedStorage.Shared.Guns)
local Map = require(script.Parent.Map)
local Soldier = require(script.Parent.Soldier)
local Bots = require(script.Parent.Bots)

local function make(class: string, name: string, parent: Instance)
	local i = Instance.new(class)
	i.Name, i.Parent = name, parent
	return i
end
local act = make("RemoteEvent", "Act", ReplicatedStorage) :: RemoteEvent -- client asks
local fx = make("RemoteEvent", "Fx", ReplicatedStorage) :: RemoteEvent -- server tells
local state = make("Configuration", "MatchState", ReplicatedStorage)
local fighterFolder = make("Folder", "Fighters", workspace)
local lootFolder = make("Folder", "Loot", workspace)
local lineup = make("Folder", "Lineup", workspace) -- players standing in the menu

local rng = Random.new()
local fighters = {} -- every fighter this match, alive or not
local byModel = {}
local byPlayer = {}
local loots = {} -- [model] = { item, pos, out }
local phase = "loading"
local flight = { from = Vector3.zero, dir = Vector3.zAxis, start = 0 }
local zone = { c = Vector3.zero, r = Config.START_RADIUS, nc = Vector3.zero, nr = Config.START_RADIUS }

local function setPhase(p: string, ends: number?)
	phase = p
	state:SetAttribute("ends", ends or 0)
	state:SetAttribute("phase", p)
end
setPhase("loading")

local function teamsLeft()
	local seen, n = {}, 0
	for _, f in fighters do
		if f.alive and not seen[f.team] then
			seen[f.team] = true
			n += 1
		end
	end
	return n
end

local function aliveList()
	local t = {}
	for _, f in fighters do
		if f.alive then
			table.insert(t, f)
		end
	end
	return t
end

local function sendInv(f)
	if f.player then
		fx:FireClient(f.player, "Inv", f.slots, f.held)
	end
end

-- ---------- items ----------
local take
local function dropLoot(item, pos: Vector3, out: Vector3?)
	local m = Guns.build(item)
	m:ScaleTo(1.2)
	m:PivotTo(CFrame.new(pos) * CFrame.Angles(0, rng:NextNumber(0, 6), if item.kind == "weapon" then math.pi / 2 else 0))
	for _, p in m:GetDescendants() do
		if p:IsA("BasePart") then
			p.Anchored = true
		end
	end
	local body = m.PrimaryPart :: BasePart
	local color = Config.TIERS[item.tier].color
	local light = Instance.new("PointLight")
	light.Color, light.Range, light.Brightness, light.Parent = color, 6, 1.2, body
	local prompt = Instance.new("ProximityPrompt")
	prompt.ActionText, prompt.ObjectText = "Pick up", Config.itemName(item)
	prompt.MaxActivationDistance, prompt.RequiresLineOfSight, prompt.Parent = 9, false, body
	m:SetAttribute("tier", item.tier)
	m.Parent = lootFolder
	loots[m] = { item = item, pos = pos, out = out or pos, model = m }
	prompt.Triggered:Connect(function(player)
		local f, loot = byPlayer[player], loots[m]
		if f and loot and phase == "play" then
			take(f, loot)
		end
	end)
end

local function equip(f, slot: number)
	f.held = slot
	f.reloading, f.using = nil, nil
	if f.gun then
		f.gun:Destroy()
		f.gun = nil
	end
	local item, hand = f.slots[slot] or nil, f.model:FindFirstChild("RightHand")
	if item and hand then
		local m = Guns.build(item)
		local body = m.PrimaryPart :: BasePart
		m:PivotTo(hand.CFrame * CFrame.new(0, -0.15, 0) * CFrame.Angles(-math.pi / 2, 0, 0))
		local w = Instance.new("WeldConstraint")
		w.Part0, w.Part1, w.Parent = hand, body, body
		m.Name = "Held"
		m.Parent = f.model
		f.gun = m
	end
	if f.hold then
		if item and item.kind == "weapon" then
			f.hold:Play(0.15)
		else
			f.hold:Stop(0.15)
		end
	end
	sendInv(f)
end

function take(f, loot): boolean
	if not f.alive or not loots[loot.model] then
		return false
	end
	local item = loot.item
	local slot
	if item.kind == "heal" then -- stack first
		for i = 1, Config.SLOTS do
			local s = f.slots[i]
			if s and s.id == item.id and s.count < Config.HEALS[item.id].stack then
				local room = Config.HEALS[item.id].stack - s.count
				local moved = math.min(room, item.count)
				s.count += moved
				item.count -= moved
				if item.count <= 0 then
					loots[loot.model] = nil
					loot.model:Destroy()
					sendInv(f)
					return true
				end
			end
		end
	end
	for i = 1, Config.SLOTS do
		if not f.slots[i] then
			slot = i
			break
		end
	end
	loots[loot.model] = nil
	loot.model:Destroy()
	if not slot then
		slot = f.held
		dropLoot(f.slots[slot], loot.pos)
	end
	f.slots[slot] = item
	if slot == f.held or (item.kind == "weapon" and not (f.slots[f.held] and f.slots[f.held].kind == "weapon")) then
		equip(f, slot)
	else
		sendInv(f)
	end
	return true
end

local function spawnChest(spot)
	local m = Instance.new("Model")
	m.Name = "Chest"
	local function box(size: Vector3, y: number, color: Color3, mat: Enum.Material)
		local p = Instance.new("Part")
		p.Size, p.CFrame, p.Color, p.Material, p.Anchored = size, CFrame.new(spot.pos + Vector3.new(0, y, 0)), color, mat, true
		p.Parent = m
		return p
	end
	m.PrimaryPart = box(Vector3.new(3.6, 1.6, 1.8), 0.8, Color3.fromRGB(74, 72, 52), Enum.Material.Metal)
	box(Vector3.new(3.7, 0.4, 1.9), 1.8, Color3.fromRGB(58, 56, 42), Enum.Material.Metal)
	box(Vector3.new(0.5, 0.5, 2), 1.4, Color3.fromRGB(196, 160, 88), Enum.Material.Metal)
	local prompt = Instance.new("ProximityPrompt")
	prompt.ActionText, prompt.ObjectText, prompt.HoldDuration = "Open", "Supply chest", 0.7
	prompt.MaxActivationDistance, prompt.RequiresLineOfSight, prompt.Parent = 9, false, m.PrimaryPart
	m.Parent = lootFolder
	local function open()
		if m.Parent then
			m:Destroy()
			dropLoot(Config.rollWeapon(rng, true), spot.pos + Vector3.new(-1.5, 1, 0), spot.out)
			dropLoot(Config.rollHeal(rng), spot.pos + Vector3.new(1.5, 1, 0), spot.out)
		end
	end
	prompt.Triggered:Connect(function(player)
		local f = byPlayer[player]
		if f and f.alive and phase == "play" then
			open()
		end
	end)
end

local function fillLoot()
	lootFolder:ClearAllChildren()
	table.clear(loots)
	for _, s in Map.spots do
		if s.chest then
			spawnChest(s)
		elseif rng:NextNumber() < 0.8 then
			dropLoot(if rng:NextNumber() < 0.6 then Config.rollWeapon(rng, false) else Config.rollHeal(rng), s.pos, s.out)
		end
	end
end

-- ---------- fighters ----------
local function newFighter(model: Model, name: string, player: Player?)
	local hum = model:WaitForChild("Humanoid") :: Humanoid
	local f = {
		model = model, name = name, player = player, hum = hum,
		root = model:WaitForChild("HumanoidRootPart") :: BasePart, head = model:WaitForChild("Head") :: BasePart,
		team = 0, alive = true, air = "ground", shield = 0, kills = 0, slots = table.create(Config.SLOTS, false), held = 1, nextShot = 0,
	}
	model.Name = name
	model:SetAttribute("kills", 0)
	model:SetAttribute("stance", "stand")
	model:SetAttribute("shield", 0)
	model:SetAttribute("alive", true)
	model.Parent = fighterFolder
	local hold = Instance.new("Animation")
	hold.AnimationId = "rbxassetid://507768375" -- Roblox's own arm-forward tool pose
	f.hold = (hum:FindFirstChildOfClass("Animator") or Instance.new("Animator", hum)):LoadAnimation(hold)
	f.hold.Priority = Enum.AnimationPriority.Action
	f.hip = hum.HipHeight
	table.insert(fighters, f)
	byModel[model] = f
	if player then
		byPlayer[player] = f
	end
	return f
end

local function eliminate(f, by, how: string)
	if not f.alive then
		return
	end
	f.alive = false
	local others = false
	for _, t in fighters do
		others = others or (t.alive and t.team == f.team)
	end
	f.place = teamsLeft() + (if others then 0 else 1)
	f.model:SetAttribute("alive", false)
	f.hum.Health = 0
	if by and by ~= f then
		by.kills += 1
		by.model:SetAttribute("kills", by.kills)
	end
	if f.gun then
		f.gun:Destroy()
	end
	local at = f.root.Position
	for i, item in f.slots do
		if item then
			local a = i * 1.3
			dropLoot(item, at + Vector3.new(math.cos(a) * 3, -1.8, math.sin(a) * 3))
		end
	end
	state:SetAttribute("alive", #aliveList())
	state:SetAttribute("teams", teamsLeft())
	Soldier.ragdoll(f.model)
	fx:FireAllClients("Kill", if by then by.name else how, f.name)
	if f.player then
		fx:FireClient(f.player, "Out", f.place, f.kills, if by then by.name else how)
	end
	task.delay(10, function()
		f.model:Destroy()
	end)
end

local function hurt(f, dmg: number, by, how: string, head: boolean?)
	if not f.alive or phase ~= "play" or (by and by ~= f and by.team == f.team) then
		return
	end
	local had = f.shield
	local hp, sh = Config.absorb(f.hum.Health, f.shield, dmg)
	f.shield = sh
	f.lastHurt, f.lastBy = os.clock(), by
	f.model:SetAttribute("shield", sh)
	if by and by.player then
		fx:FireClient(by.player, "Hit", f.model, dmg, head == true, had > 0, had > 0 and sh <= 0, hp <= 0)
	end
	if f.player then
		fx:FireClient(f.player, "Hurt", if by then by.root.Position else nil)
	end
	if hp <= 0 then
		eliminate(f, by, how)
	else
		f.hum.Health = hp
	end
end

-- ---------- shooting ----------
local mapOnly = RaycastParams.new()
mapOnly.FilterType = Enum.RaycastFilterType.Include

local function heldWeapon(f)
	local item = f.slots[f.held]
	return if item and item.kind == "weapon" then item else nil
end

-- true when the gun may fire now; spends the round
local function trigger(f, slack: number)
	local item, now = heldWeapon(f), os.clock()
	if not item or not f.alive or f.air ~= "ground" or phase ~= "play" or f.reloading or item.ammo <= 0 or now < f.nextShot then
		return nil
	end
	f.nextShot = now + Config.WEAPONS[item.id].rate * slack
	f.using = nil
	item.ammo -= 1
	return item
end

local function reload(f)
	local item = heldWeapon(f)
	if not item or f.reloading or item.ammo >= Config.WEAPONS[item.id].mag then
		return
	end
	local token = {}
	f.reloading = token
	task.delay(Config.WEAPONS[item.id].reload, function()
		if f.reloading == token and f.alive then
			f.reloading = nil
			item.ammo = Config.WEAPONS[item.id].mag
			sendInv(f)
		end
	end)
end

local function useHeal(f)
	local item = f.slots[f.held]
	if not item or item.kind ~= "heal" or f.using or not f.alive then
		return
	end
	local h = Config.HEALS[item.id]
	if not ((h.hp > 0 and f.hum.Health < h.cap) or (h.sh > 0 and f.shield < h.cap)) then
		return
	end
	local token = {}
	f.using = token
	if f.player then
		fx:FireClient(f.player, "Using", h.time, h.name)
	end
	task.delay(h.time, function()
		if f.using ~= token or not f.alive then
			return
		end
		f.using = nil
		if h.hp > 0 then
			f.hum.Health = math.max(f.hum.Health, math.min(h.cap, f.hum.Health + h.hp))
		end
		f.shield = math.max(f.shield, math.min(h.cap, f.shield + h.sh))
		f.model:SetAttribute("shield", f.shield)
		item.count -= 1
		if item.count <= 0 then
			f.slots[f.held] = false
			equip(f, f.held)
		else
			sendInv(f)
		end
	end)
end

local function finite(v)
	return typeof(v) == "Vector3" and v.X == v.X and v.Y == v.Y and v.Z == v.Z and v.Magnitude < 1e5
end

-- shots = { { point, part? } } picked by the client; the server checks each one is possible
-- shortcut: spread is rolled on the client, move it here if aimbots become a problem
local function playerFire(f, shots)
	if typeof(shots) ~= "table" then
		return
	end
	local item = trigger(f, 0.8)
	if not item then
		return
	end
	local w, from, ends = Config.WEAPONS[item.id], f.head.Position, {}
	local total = {}
	for i = 1, w.pellets do
		local s = shots[i]
		if typeof(s) ~= "table" or not finite(s[1]) then
			break
		end
		local point, hitPart = s[1], s[2]
		local dist = (point - from).Magnitude
		table.insert(ends, point)
		if typeof(hitPart) == "Instance" and hitPart.Parent and dist <= w.range * 2.5 then
			local t = byModel[hitPart.Parent]
			-- the claimed point must be on the target (allowing for lag) with nothing solid in the way
			if t and t ~= f and t.alive and (point - t.root.Position).Magnitude < 12 then
				local block = workspace:Raycast(from, point - from, mapOnly)
				if not block or (block.Position - point).Magnitude < 3 then
					local head = hitPart.Name == "Head"
					total[t] = total[t] or { dmg = 0, head = false }
					total[t].dmg += Config.damage(item.id, item.tier, dist, head)
					total[t].head = total[t].head or head
				end
			end
		end
	end
	for t, d in total do
		hurt(t, d.dmg, f, "", d.head)
	end
	for _, p in Players:GetPlayers() do
		if p ~= f.player then
			fx:FireClient(p, "Shot", f.model, ends, w.type)
		end
	end
end

local function botFire(f, aim: Vector3, wobble: number)
	local item = trigger(f, 1)
	if not item then
		return
	end
	local w, from, ends, total = Config.WEAPONS[item.id], f.head.Position, {}, {}
	local params = RaycastParams.new()
	params.FilterDescendantsInstances = { f.model, lootFolder }
	for i = 1, w.pellets do
		local err = w.spread + wobble
		local dir = ((aim - from).Unit + rng:NextUnitVector() * rng:NextNumber() * err).Unit
		local hit = workspace:Raycast(from, dir * w.range * 2.5, params)
		ends[i] = if hit then hit.Position else from + dir * w.range * 2.5
		local t = hit and byModel[hit.Instance.Parent]
		if hit and t then
			total[t] = (total[t] or 0) + Config.damage(item.id, item.tier, hit.Distance, hit.Instance.Name == "Head")
		end
	end
	for t, d in total do
		hurt(t, d, f, "")
	end
	fx:FireAllClients("Shot", f.model, ends, w.type)
end

-- ---------- dropping ----------
local function setAnchored(f, on: boolean)
	f.root.Anchored = on
end

local function jump(f)
	if f.air ~= "plane" or not f.alive then
		return
	end
	f.air = "falling"
	local at = Config.planeAt(flight.from, flight.dir, workspace:GetServerTimeNow() - flight.start) - Vector3.new(0, 12, 0)
	f.model:PivotTo(CFrame.lookAt(at, at + flight.dir))
	f.model:SetAttribute("air", "falling")
	if f.player then
		setAnchored(f, false)
		f.root:SetNetworkOwner(f.player)
	end
end

local CANOPY = Color3.fromRGB(120, 104, 78)
local function glide(f, on: boolean)
	local old = f.model:FindFirstChild("Canopy")
	if on and not old and f.air == "falling" then
		local m = Instance.new("Model")
		m.Name = "Canopy"
		for i = -3, 3 do
			local p = Instance.new("Part")
			p.Size, p.Color, p.Material = Vector3.new(3.1, 0.25, 6), if i % 2 == 0 then CANOPY else Color3.fromRGB(74, 58, 42), Enum.Material.Fabric
			p.CanCollide, p.CanQuery, p.CanTouch, p.Massless = false, false, false, true
			p.CFrame = f.root.CFrame * CFrame.new(i * 2.9, 11 - math.abs(i) ^ 1.7 * 0.45, 0) * CFrame.Angles(0, 0, -i * 0.13)
			local w = Instance.new("WeldConstraint")
			w.Part0, w.Part1, w.Parent = f.root, p, p
			p.Parent = m
		end
		m.Parent = f.model
	elseif not on and old then
		old:Destroy()
	end
end

local function landed(f)
	if f.air == "falling" then
		f.air = "ground"
		glide(f, false)
		f.model:SetAttribute("air", "ground")
	end
end

-- ---------- player requests ----------
-- A published game runs each match in its own reserved server, so the public servers stay free as lobbies.
-- In Studio, or if a teleport fails, the match runs right here instead.
local isMatchServer = game.PrivateServerId ~= "" and game.PrivateServerOwnerId == 0
local function toLobby(players: { Player })
	if #players > 0 then
		local ok, err = pcall(TeleportService.TeleportAsync, TeleportService, game.PlaceId, players)
		if not ok then
			warn("Could not return to the lobby:", err)
		end
	end
end
local function leave(player: Player)
	local f = byPlayer[player]
	if f and f.alive then
		return
	end
	if isMatchServer then
		toLobby({ player })
	end
end

act.OnServerEvent:Connect(function(player, kind, a)
	local f = byPlayer[player]
	if kind == "Mode" and Config.mode(a) then
		player:SetAttribute("mode", a)
		return
	elseif kind == "Ready" and not f then
		player:SetAttribute("ready", a == true)
		return
	elseif kind == "Leave" then
		leave(player)
		return
	end
	if not f or not f.alive then
		return
	end
	if kind == "Stance" and (a == "stand" or a == "crouch" or a == "slide") then
		f.model:SetAttribute("stance", a)
	elseif kind == "Fire" then
		playerFire(f, a)
	elseif kind == "Jump" then
		jump(f)
	elseif kind == "Glide" then
		glide(f, true)
	elseif kind == "Land" then
		landed(f)
	elseif phase ~= "play" then
		return
	elseif kind == "Reload" then
		reload(f)
	elseif kind == "Use" then
		useHeal(f)
	elseif kind == "Slot" and typeof(a) == "number" and a % 1 == 0 and a >= 1 and a <= Config.SLOTS then
		equip(f, a)
	elseif kind == "Drop" and f.slots[f.held] then
		local item = f.slots[f.held]
		f.slots[f.held] = false
		dropLoot(item, f.root.Position + f.root.CFrame.LookVector * 4 - Vector3.new(0, 1.8, 0))
		equip(f, f.held)
	end
end)

Players.PlayerRemoving:Connect(function(player)
	local f = byPlayer[player]
	if f then
		byPlayer[player] = nil
		eliminate(f, nil, "Left the match")
	end
end)

-- ---------- match ----------
local function clear()
	for _, f in fighters do
		f.alive = false -- stops bots still dropping when the match ended early
	end
	table.clear(fighters)
	table.clear(byModel)
	table.clear(byPlayer)
	fighterFolder:ClearAllChildren()
end

-- the menu shows your soldier standing in the street with the other players
local STAGE = CFrame.new(42, 5.2, 20)
local function standIn(player: Player)
	if player:GetAttribute("spawning") then
		return
	end
	player:SetAttribute("spawning", true)
	local ok, err = pcall(Soldier.spawn, player, rng)
	player:SetAttribute("spawning", nil)
	local char = player.Character
	if not ok or not char then
		warn("Could not spawn", player.Name, err)
		return
	end
	if byPlayer[player] or not player.Parent then
		return
	end
	local used = {}
	for _, c in lineup:GetChildren() do
		used[c:GetAttribute("slot")] = true
	end
	local slot = 0
	while used[slot] do
		slot += 1
	end
	char:SetAttribute("slot", slot)
	local root = char:WaitForChild("HumanoidRootPart") :: BasePart
	root.Anchored = true
	-- rows of five, filling outwards from the middle
	local col, row = slot % 5, slot // 5
	local x = (if col % 2 == 0 then -col / 2 else (col + 1) / 2) * 4.5
	char:PivotTo(STAGE * CFrame.new(x, 0, row * 5 + math.abs(x) * 0.25))
	char.Parent = lineup
end

local function arrive(player: Player)
	player:SetAttribute("mode", player:GetAttribute("mode") or "solos")
	player:SetAttribute("ready", false)
	standIn(player)
end

local NAMES = { "Kestrel", "Mateo", "Ines", "Okafor", "Rook", "Yusuf", "Halden", "Priya", "Sable", "Tomas", "Ngozi", "Wren", "Dario", "Amara", "Jonas", "Farid", "Mika", "Corvo", "Leila", "Bram", "Sefa", "Orson", "Zuri", "Nils", "Tariq", "Vega", "Anouk", "Kofi", "Remy", "Hana" }

local function randomIn(c: Vector3, r: number)
	local a, d = rng:NextNumber(0, 2 * math.pi), math.sqrt(rng:NextNumber()) * r
	return c + Vector3.new(math.cos(a) * d, 0, math.sin(a) * d)
end

local function runZone(live)
	for _, s in Config.ZONE do
		local from, fromR = zone.c, zone.r
		zone.nc, zone.nr = randomIn(from, math.min(fromR - s.radius, 620)), s.radius
		state:SetAttribute("next", zone.nc)
		state:SetAttribute("nextRadius", zone.nr)
		state:SetAttribute("closeAt", workspace:GetServerTimeNow() + s.wait)
		local t, tick = 0, 0
		while t < s.wait + s.close do
			local dt = task.wait(0.1)
			if not live() then
				return
			end
			t += dt
			tick += dt
			if t > s.wait then
				local k = math.min(1, (t - s.wait) / s.close)
				zone.c, zone.r = from:Lerp(zone.nc, k), fromR + (zone.nr - fromR) * k
				state:SetAttribute("center", zone.c)
				state:SetAttribute("radius", zone.r)
			end
			if tick >= 1 then
				tick -= 1
				for _, f in aliveList() do
					local p = f.root.Position
					if f.air == "ground" and Vector2.new(p.X - zone.c.X, p.Z - zone.c.Z).Magnitude > zone.r then
						hurt(f, s.dmg, nil, "The zone")
					end
				end
			end
		end
	end
	-- the circle is gone: keep hurting everyone until one is left
	while live() do
		for _, f in aliveList() do
			hurt(f, 10, nil, "The zone")
		end
		task.wait(1)
	end
end

local api = {
	fighters = fighters, loots = loots, zone = zone, flight = flight, rng = rng, loot = lootFolder,
	phase = function() return phase end,
	-- who this bot sticks with: a human teammate first, else the first bot of the team still up
	leader = function(f)
		local best
		for _, t in fighters do
			if t.alive and t.team == f.team then
				if t.player then
					return t
				end
				best = best or t
			end
		end
		return if best ~= f then best else nil
	end,
	stance = function(f, s: string)
		if f.model:GetAttribute("stance") ~= s then
			f.model:SetAttribute("stance", s)
			f.hum.HipHeight = f.hip - (if s == "crouch" then Config.CROUCH.drop else 0)
		end
	end,
	take = take, equip = equip, fire = botFire, reload = reload, useHeal = useHeal, heldWeapon = heldWeapon,
	jump = jump, glide = glide, landed = landed, anchor = setAnchored,
}

-- friends who queued together land on the same team; bots fill what is left
local function makeTeams(players: { Player }, size: number)
	local left, teams = table.clone(players), {}
	while #left > 0 do
		local first = table.remove(left, 1) :: Player
		local team = { first }
		for pass = 1, 2 do
			for i = #left, 1, -1 do
				if #team < size then
					local ok, friends = pcall(first.IsFriendsWithAsync, first, left[i].UserId)
					if pass == 2 or (ok and friends) then
						table.insert(team, table.remove(left, i) :: Player)
					end
				end
			end
		end
		table.insert(teams, team)
	end
	return teams
end

local function playMatch(mode, players: { Player })
	clear()
	zone.c, zone.r, zone.nc, zone.nr = Vector3.zero, Config.START_RADIUS, Vector3.zero, Config.START_RADIUS
	state:SetAttribute("center", zone.c)
	state:SetAttribute("radius", zone.r)
	state:SetAttribute("next", zone.c)
	state:SetAttribute("nextRadius", zone.r)
	state:SetAttribute("closeAt", 0)
	state:SetAttribute("winner", 0)
	state:SetAttribute("mode", mode.id)
	state:SetAttribute("clock", rng:NextNumber(7.4, 17.7)) -- random time of day, morning to sunset
	setPhase("boarding")
	fillLoot()

	local team = 0
	local function add(model: Model, name: string, player: Player?)
		local f = newFighter(model, name, player)
		f.team, f.air = team, "plane"
		model:SetAttribute("team", team)
		model:SetAttribute("air", "plane")
		setAnchored(f, true)
		model:PivotTo(CFrame.new(#fighters * 8, 900, 0))
		return f
	end
	local bots = 0
	local function addBot()
		bots += 1
		local f = add(Soldier.bot(rng), NAMES[(bots - 1) % #NAMES + 1] .. (if bots > #NAMES then " II" else ""), nil)
		f.skill = rng:NextNumber(0.15, 0.9)
		if bots % 5 == 0 then
			task.wait()
		end
	end
	for _, t in makeTeams(players, mode.size) do
		team += 1
		local seats = 0
		for _, p in t do
			local char = p.Character
			if p.Parent and char and char:FindFirstChild("HumanoidRootPart") then
				p:SetAttribute("ready", false)
				local f = add(char, p.DisplayName, p)
				seats += 1
				f.hum.Died:Connect(function() -- fell out of the world or reset the character
					if phase == "play" then
						eliminate(f, nil, "The island")
					end
				end)
			end
		end
		while seats > 0 and seats < mode.size do
			addBot()
			seats += 1
		end
	end
	while #fighters < mode.fighters do
		team += 1
		for _ = 1, mode.size do
			addBot()
		end
	end
	state:SetAttribute("alive", #aliveList())
	state:SetAttribute("teams", teamsLeft())

	local a = rng:NextNumber(0, 2 * math.pi)
	flight.dir = Vector3.new(math.cos(a), 0, math.sin(a))
	flight.from = flight.dir * -Config.PLANE.length / 2 + Vector3.new(flight.dir.Z, 0, -flight.dir.X) * rng:NextNumber(-250, 250) + Vector3.new(0, Config.PLANE.height, 0)
	flight.start = workspace:GetServerTimeNow() + 1
	state:SetAttribute("planeFrom", flight.from)
	state:SetAttribute("planeDir", flight.dir)
	state:SetAttribute("planeStart", flight.start)
	mapOnly.FilterDescendantsInstances = { (workspace :: any).Map, workspace.Terrain }

	local id = {}
	api.match = id
	local function live()
		return api.match == id and phase == "play"
	end
	setPhase("play")
	for _, f in fighters do
		if not f.player then
			task.spawn(Bots.run, f, api, id)
		end
	end
	-- push out anyone still aboard while there is island below; bots time their own jump
	task.delay(1 + Config.PLANE.length * 0.8 / Config.PLANE.speed, function()
		if live() then
			for _, f in fighters do
				if f.player then
					jump(f)
				end
			end
		end
	end)
	task.spawn(runZone, live)

	-- ends with one team left, or once every human is out
	while true do
		task.wait(0.25)
		local humans = 0
		for _, f in aliveList() do
			if f.player then
				humans += 1
			end
		end
		if teamsLeft() <= 1 or humans == 0 then
			break
		end
	end
	task.wait(1)
	local left = aliveList()
	if teamsLeft() == 1 then
		state:SetAttribute("winner", left[1].team)
	end
	setPhase("over", workspace:GetServerTimeNow() + Config.END_TIME)
	task.wait(Config.END_TIME)
	api.match = nil
	clear()
end

local function safeMatch(mode, players: { Player })
	local ok, err = xpcall(playMatch, debug.traceback, mode, players)
	if not ok then
		warn("Match stopped:", err)
		api.match = nil
		clear()
	end
end

local function launch(mode, players: { Player })
	if not RunService:IsStudio() then
		local ok, err = pcall(function()
			local options = Instance.new("TeleportOptions")
			options.ReservedServerAccessCode = TeleportService:ReserveServerAsync(game.PlaceId)
			options:SetTeleportData({ mode = mode.id, count = #players })
			TeleportService:TeleportAsync(game.PlaceId, players, options)
		end)
		if ok then
			return
		end
		warn("Playing here, teleport failed:", err)
	end
	safeMatch(mode, players)
	setPhase("menu")
	for _, p in Players:GetPlayers() do
		if not (p.Character and p.Character.Parent == lineup) then
			task.spawn(arrive, p)
		end
	end
end

local function runLobby()
	setPhase("menu")
	Players.PlayerAdded:Connect(arrive)
	for _, p in Players:GetPlayers() do
		task.spawn(arrive, p)
	end
	local ends = {}
	while true do
		task.wait(0.25)
		for _, mode in Config.MODES do
			local queue = {}
			for _, p in Players:GetPlayers() do
				if p:GetAttribute("ready") and p:GetAttribute("mode") == mode.id and p.Character and p.Character.Parent == lineup and #queue < mode.fighters then
					table.insert(queue, p)
				end
			end
			local now = workspace:GetServerTimeNow()
			ends[mode.id] = if #queue > 0 then ends[mode.id] or now + Config.QUEUE_TIME else nil
			state:SetAttribute(mode.id .. "Queue", #queue)
			state:SetAttribute(mode.id .. "Ends", ends[mode.id] or 0)
			if #queue > 0 and (now >= ends[mode.id] or #queue == mode.fighters) then
				ends[mode.id] = nil
				for _, p in queue do
					p:SetAttribute("ready", false)
				end
				launch(mode, queue)
			end
		end
	end
end

-- a reserved server plays one match for the players sent to it, then sends them back
local function runMatchServer()
	setPhase("boarding")
	while #Players:GetPlayers() == 0 do
		task.wait(0.5)
	end
	local data = Players:GetPlayers()[1]:GetJoinData().TeleportData :: any
	local mode = typeof(data) == "table" and Config.mode(data.mode) or Config.MODES[1]
	local count = if typeof(data) == "table" and typeof(data.count) == "number" then data.count else 1
	local deadline = os.clock() + 20
	while #Players:GetPlayers() < count and os.clock() < deadline do
		task.wait(0.5)
	end
	local players = Players:GetPlayers()
	for _, p in players do
		standIn(p)
	end
	Players.PlayerAdded:Connect(function(p) -- too late for this match
		toLobby({ p })
	end)
	safeMatch(mode, players)
	while true do
		toLobby(Players:GetPlayers())
		task.wait(10)
	end
end

Map.build()
RunService.Heartbeat:Wait()
if isMatchServer then
	runMatchServer()
else
	runLobby()
end
