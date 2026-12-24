-- Bot brain: drop near loot, gear up, rotate with the zone, then hunt.
local PathfindingService = game:GetService("PathfindingService")
local RunService = game:GetService("RunService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Config = require(ReplicatedStorage.Shared.Config)

local Bots = {}

local ANIMS = { idle = "rbxassetid://507766388", run = "rbxassetid://913376220" } -- Roblox's own R15 set

local function flat(v: Vector3)
	return Vector3.new(v.X, 0, v.Z)
end

local function drop(f, api)
	local flight, rng = api.flight, api.rng
	local boss = api.leader(f)
	local human = boss and boss.player
	if human then -- follow a human teammate out of the plane
		while boss.alive and boss.air == "plane" do
			task.wait(0.2)
		end
		task.wait(rng:NextNumber(0.2, 0.9))
	elseif boss then
		task.wait(0.1) -- let the leader choose first
	end
	-- pick loot close to the flight path so the glide can reach it
	local list, best, bestScore = {}, if boss and not human then boss.dropLoot else nil, math.huge
	for _, l in api.loots do
		table.insert(list, l)
	end
	for _ = 1, if human then 60 elseif best then 0 else 8 do
		local l = list[rng:NextInteger(1, math.max(1, #list))]
		if l then
			local rel = flat(l.out - flight.from)
			local side = if human then flat(l.out - boss.root.Position).Magnitude else (rel - flight.dir * rel:Dot(flight.dir)).Magnitude + rng:NextNumber(0, 200)
			if side < bestScore then
				best, bestScore = l, side
			end
		end
	end
	f.dropLoot = best
	local out = if best then best.out else Vector3.zero
	local along = flat(out - flight.from):Dot(flight.dir)
	task.wait(if human then 0 else math.max(0.5, flight.start - workspace:GetServerTimeNow() + math.clamp(along - 150, 100, Config.PLANE.length - 50) / Config.PLANE.speed))
	api.jump(f)
	local params = RaycastParams.new()
	params.FilterType = Enum.RaycastFilterType.Include
	params.FilterDescendantsInstances = { workspace.Terrain, (workspace :: any).Map }
	local spread = if boss then 9 else 3
	local spot = out + Vector3.new(rng:NextNumber(-spread, spread), 0, rng:NextNumber(-3, 3))
	local ground = workspace:Raycast(Vector3.new(spot.X, 300, spot.Z), Vector3.new(0, -400, 0), params)
	local from, to = f.root.Position, Vector3.new(spot.X, (if ground then ground.Position.Y else 0) + 3.2, spot.Z)
	local time = math.max((flat(to - from)).Magnitude / 75, 8) + rng:NextNumber(0, 3)
	local t = 0
	while t < time and f.alive do
		t += RunService.Heartbeat:Wait()
		local k = math.min(1, t / time)
		-- quick dive, slow finish under the canopy
		local y = from.Y + (to.Y - from.Y) * (1 - (1 - k) ^ 1.6)
		local p = from:Lerp(to, k)
		f.model:PivotTo(CFrame.lookAt(Vector3.new(p.X, y, p.Z), Vector3.new(to.X, y, to.Z) + flight.dir * 0.1))
		if y - to.Y < Config.FALL.openAt then
			api.glide(f, true)
		end
	end
	if f.alive then
		api.landed(f)
		api.anchor(f, false)
		f.root:SetNetworkOwner(nil)
	end
end

local function walk(f, goal: Vector3, now: number)
	local root = f.root.Position
	if not f.path or (f.goal - goal).Magnitude > 8 or now > f.pathUntil then
		local path = PathfindingService:CreatePath({ AgentRadius = 1.6, AgentHeight = 5, AgentCanJump = true, WaypointSpacing = 6 })
		local ok = pcall(path.ComputeAsync, path, root, goal)
		f.goal, f.pathUntil = goal, now + 8
		f.path = if ok and path.Status == Enum.PathStatus.Success then path:GetWaypoints() else {}
		f.wp = 2
		f.noPath = #f.path == 0
	end
	while f.path[f.wp] and flat(f.path[f.wp].Position - root).Magnitude < 4 and math.abs(f.path[f.wp].Position.Y - root.Y) < 5 do
		f.wp += 1
	end
	local wp = f.path[f.wp]
	if wp and wp.Action == Enum.PathWaypointAction.Jump then
		f.hum.Jump = true
	end
	f.hum:MoveTo(if wp then wp.Position else goal)
	-- stuck: hop and look for another way
	if not f.checkAt or now > f.checkAt then
		if f.checkPos and (f.checkPos - root).Magnitude < 2 then
			f.hum.Jump = true
			f.path = nil
			f.stuck = (f.stuck or 0) + 1
		else
			f.stuck = 0
		end
		f.checkAt, f.checkPos = now + 1.5, root
	end
end

local function findEnemy(f, api)
	local eye, best, bestD = f.head.Position, nil, 90 + f.skill * 190
	local params = RaycastParams.new()
	params.FilterType = Enum.RaycastFilterType.Include
	params.FilterDescendantsInstances = { (workspace :: any).Map, workspace.Terrain }
	for _, t in api.fighters do
		if t.team ~= f.team and t.alive and t.air == "ground" then
			local to = t.head.Position - eye
			local d = to.Magnitude
			-- notices things in front of it, very close, or whoever just shot it
			local sees = d < 30 or f.root.CFrame.LookVector:Dot(to.Unit) > 0.2 or t == f.enemy or (t == f.lastBy and os.clock() - (f.lastHurt or 0) < 4)
			if d < bestD and sees and not workspace:Raycast(eye, to, params) then
				best, bestD = t, d
			end
		end
	end
	return best, bestD
end

-- best gun for this distance
local function bestGun(f, dist: number)
	local slot, score = nil, -1
	for i, s in f.slots do
		if s and s.kind == "weapon" then
			local w = Config.WEAPONS[s.id]
			local v = Config.damage(s.id, s.tier, dist, false) * w.pellets / w.rate * (if dist > w.range * 1.6 then 0.2 else 1) * (if s.ammo > 0 then 1 else 0.3)
			if v > score then
				slot, score = i, v
			end
		end
	end
	return slot
end

local function healSlot(f)
	for i, s in f.slots do
		if s and s.kind == "heal" then
			local h = Config.HEALS[s.id]
			if (h.hp > 0 and f.hum.Health < h.cap - 10) or (h.sh > 0 and f.shield < h.cap) then
				return i
			end
		end
	end
	return nil
end

local function nearestLoot(f, api, needGun: boolean, now: number)
	local best, bestD = nil, 320
	for _, l in api.loots do
		if not needGun or l.item.kind == "weapon" then
			local d = (l.pos - f.root.Position).Magnitude + math.abs(l.pos.Y - f.root.Position.Y) * 2
			local c = l.pos - api.zone.c
			if d < bestD and (f.skip[l.model] or 0) < now and flat(c).Magnitude < api.zone.r then
				best, bestD = l, d
			end
		end
	end
	return best
end

local function think(f, api, now: number, dt: number)
	local guns, items = 0, 0
	for _, s in f.slots do
		if s then
			items += 1
			guns += if s.kind == "weapon" then 1 else 0
		end
	end
	local pos = f.root.Position
	local enemy, dist = findEnemy(f, api)
	if enemy ~= f.enemy then
		f.enemy = enemy
		f.reactAt = now + 0.9 - f.skill * 0.6
	end

	if enemy and guns > 0 then
		local want = bestGun(f, dist)
		if want and want ~= f.held then
			api.equip(f, want)
		end
		local item = api.heldWeapon(f)
		f.turn.Enabled, f.hum.AutoRotate = true, false
		f.turn.CFrame = CFrame.lookAt(pos, Vector3.new(enemy.root.Position.X, pos.Y, enemy.root.Position.Z))
		-- strafe, and close in or back off to suit the gun
		if now > (f.strafeAt or 0) then
			f.strafeAt, f.side = now + api.rng:NextNumber(0.6, 1.6), if api.rng:NextNumber() < 0.5 then -1 else 1
		end
		api.stance(f, if dist > 70 and f.skill > 0.45 and f.side == 1 then "crouch" else "stand")
		if item then
			local w = Config.WEAPONS[item.id]
			local fwd = if dist > w.range * 0.8 then 1 elseif dist < w.range * 0.25 then -0.6 else 0
			f.hum:MoveTo(pos + f.turn.CFrame.RightVector * f.side * 9 + f.turn.CFrame.LookVector * fwd * 9)
			f.path = nil
			if item.ammo <= 0 then
				api.reload(f)
			elseif now > f.reactAt then
				local moving = enemy.root.AssemblyLinearVelocity.Magnitude / 25
				local wobble = (0.012 + (1 - f.skill) * 0.045) * (1 + moving * 0.6)
				local aim = enemy.root.Position + Vector3.new(0, 0.6, 0)
				for i = 1, if w.auto then math.max(1, math.floor(dt / w.rate)) else 1 do
					f.nextShot = if i > 1 then 0 else f.nextShot
					api.fire(f, aim, wobble)
				end
			end
		end
		return
	end
	f.turn.Enabled, f.hum.AutoRotate = false, true
	api.stance(f, "stand")

	-- quiet moment: heal, reload
	if f.using then
		f.hum:MoveTo(pos)
		return
	end
	local safe = now - (f.lastHurt or 0) > 3
	local outside = flat(pos - api.zone.nc).Magnitude > math.max(api.zone.nr * 0.85, 4)
	local h = safe and flat(pos - api.zone.c).Magnitude < api.zone.r and healSlot(f)
	if h then
		api.equip(f, h)
		api.useHeal(f)
		return
	end
	local item = api.heldWeapon(f)
	if item and item.ammo < Config.WEAPONS[item.id].mag * 0.5 then
		api.reload(f)
	elseif not item and guns > 0 then
		api.equip(f, bestGun(f, 60) or f.held)
	end

	-- stay with the team
	local boss = api.leader(f)
	local apart = if boss and boss.air == "ground" then (boss.root.Position - pos).Magnitude else 0
	if boss and apart > (if guns == 0 then 120 else 60) then
		walk(f, boss.root.Position, now)
		return
	end

	-- loot until geared, then get inside the next circle, then hunt
	local loot = if guns == 0 or (items < 4 and not (outside and guns > 0)) then nearestLoot(f, api, guns < 2, now) else nil
	if loot then
		if (loot.pos - pos).Magnitude < 7 then
			api.take(f, loot)
			return
		end
		walk(f, loot.pos, now)
		if f.noPath or (f.stuck or 0) >= 2 then
			f.skip[loot.model] = now + 30
			f.path, f.stuck = nil, 0
		end
		return
	end
	if outside or not f.roam or flat(f.roam - pos).Magnitude < 10 or now > f.roamUntil then
		local target
		if outside then
			local a = api.rng:NextNumber(0, 2 * math.pi)
			target = if f.roam and flat(f.roam - api.zone.nc).Magnitude <= api.zone.nr and now < f.roamUntil then f.roam else api.zone.nc + Vector3.new(math.cos(a), 0, math.sin(a)) * api.zone.nr * 0.5
		else
			-- head towards someone nearby, roughly, the way a player follows gunfire
			local near, nd = nil, 500
			for _, t in api.fighters do
				if t.team ~= f.team and t.alive and t.air == "ground" and (t.root.Position - pos).Magnitude < nd then
					near, nd = t, (t.root.Position - pos).Magnitude
				end
			end
			local around = if near then near.root.Position else api.zone.nc
			if boss then
				around = boss.root.Position
			end
			target = around + Vector3.new(api.rng:NextNumber(-25, 25), 0, api.rng:NextNumber(-25, 25))
		end
		if target ~= f.roam then
			f.roam, f.roamUntil = target, now + 20
		end
	end
	walk(f, f.roam, now)
	if f.noPath or (f.stuck or 0) >= 2 then -- can't get there: pick somewhere else next time
		f.roam, f.path, f.stuck = nil, nil, 0
	end
end

function Bots.run(f, api, id)
	local animator = f.hum:FindFirstChildOfClass("Animator") :: Animator
	local tracks = {}
	for name, asset in ANIMS do
		local a = Instance.new("Animation")
		a.AnimationId = asset
		tracks[name] = animator:LoadAnimation(a)
		tracks[name].Looped = true
	end
	tracks.idle:Play()
	f.hum.Running:Connect(function(speed)
		if speed > 1 then
			if not tracks.run.IsPlaying then
				tracks.run:Play(0.15)
			end
			tracks.run:AdjustSpeed(speed / 16)
		else
			tracks.run:Stop(0.15)
		end
	end)
	local at = Instance.new("Attachment", f.root)
	local turn = Instance.new("AlignOrientation")
	turn.Mode, turn.Attachment0, turn.Responsiveness, turn.MaxTorque, turn.Enabled = Enum.OrientationAlignmentMode.OneAttachment, at, 25, 1e6, false
	turn.Parent = f.root
	f.turn, f.skip = turn, setmetatable({}, { __mode = "k" })
	f.hum.WalkSpeed = 19 + f.skill * 4

	drop(f, api)
	local last = os.clock()
	while f.alive and api.match == id and api.phase() == "play" do
		local now = os.clock()
		local ok, err = pcall(think, f, api, now, now - last)
		if not ok then
			warn("Bot", f.name, err)
		end
		last = now
		task.wait(0.2 + api.rng:NextNumber() * 0.08)
	end
end

return Bots
