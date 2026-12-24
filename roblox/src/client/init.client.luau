-- Input, camera, shooting feel and effects. The server decides every result.
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")
local UserInputService = game:GetService("UserInputService")
local ContextActionService = game:GetService("ContextActionService")
local StarterGui = game:GetService("StarterGui")
local Lighting = game:GetService("Lighting")
local Debris = game:GetService("Debris")

local Config = require(ReplicatedStorage:WaitForChild("Shared"):WaitForChild("Config"))
local Hud = require(script:WaitForChild("Hud"))
local Menu = require(script:WaitForChild("Menu"))
local Reticle = require(script:WaitForChild("Reticle"))
local Sfx = require(script:WaitForChild("Sfx"))
local act = ReplicatedStorage:WaitForChild("Act") :: RemoteEvent
local fx = ReplicatedStorage:WaitForChild("Fx") :: RemoteEvent
local state = ReplicatedStorage:WaitForChild("MatchState")
local fighters = workspace:WaitForChild("Fighters")
local lootFolder = workspace:WaitForChild("Loot")
local lineup = workspace:WaitForChild("Lineup")
require(script:WaitForChild("Stance"))(fighters)
Reticle.init(Hud.gui)
local player = Players.LocalPlayer
local rng = Random.new()

local yaw, pitch, kick = 0, -0.2, 0
local firing, fresh, aiming, sprinting = false, false, false, false
local crouched, slideStart, slideDir, lastSlide, sentStance = false, nil :: number?, Vector3.zero, 0, "stand"
local items, held = {}, 1
local nextShot, reloadUntil = 0, 0
local out = false -- eliminated this match

pcall(function()
	StarterGui:SetCoreGuiEnabled(Enum.CoreGuiType.Backpack, false)
	StarterGui:SetCoreGuiEnabled(Enum.CoreGuiType.Health, false)
	StarterGui:SetCoreGuiEnabled(Enum.CoreGuiType.PlayerList, false)
end)
-- the default top-left chat covers the minimap
;(game:GetService("TextChatService"):WaitForChild("ChatWindowConfiguration") :: ChatWindowConfiguration).VerticalAlignment = Enum.VerticalAlignment.Center

local function attr(name: string): any
	return state:GetAttribute(name)
end
local function body()
	local char = player.Character
	if char and char.Parent == fighters and char:GetAttribute("alive") then
		return char, char:FindFirstChild("HumanoidRootPart") :: BasePart?, char:FindFirstChildOfClass("Humanoid")
	end
	return nil, nil, nil
end
local function weapon()
	local it = items[held]
	return if it and it.kind == "weapon" then it else nil
end

-- ---------- look ----------
local function effect(class: string, props)
	local e = Instance.new(class) :: any
	for k, v in props do
		e[k] = v
	end
	e.Parent = Lighting
	return e
end
effect("Atmosphere", { Density = 0.32, Offset = 0.15, Color = Color3.fromRGB(206, 192, 168), Decay = Color3.fromRGB(120, 104, 88), Glare = 0, Haze = 1.4 })
effect("ColorCorrectionEffect", { Contrast = 0.12, Saturation = -0.14, TintColor = Color3.fromRGB(255, 248, 236) })
effect("BloomEffect", { Intensity = 0.25, Size = 18, Threshold = 1.6 })
Lighting.Brightness, Lighting.OutdoorAmbient, Lighting.ShadowSoftness = 2.4, Color3.fromRGB(128, 122, 116), 0.25
Lighting.Ambient = Color3.fromRGB(96, 92, 88) -- rooms were nearly black

local effects = Instance.new("Folder")
effects.Name = "Effects"
effects.Parent = workspace
local function shotFx(model: Model, ends: { Vector3 }, kind: string)
	local gun = model:FindFirstChild("Held")
	local muzzle = (gun and gun:FindFirstChild("Muzzle", true) or model:FindFirstChild("Head")) :: any
	if not muzzle then
		return
	end
	local from = if muzzle:IsA("Attachment") then muzzle.WorldPosition else muzzle.Position
	Sfx.at("shot_" .. kind, from, 1)
	local flash = Instance.new("PointLight")
	flash.Color, flash.Range, flash.Brightness, flash.Parent = Color3.fromRGB(255, 200, 130), 14, 5, muzzle
	Debris:AddItem(flash, 0.05)
	for _, to in ends do
		local len = (to - from).Magnitude
		if len > 1 then
			local t = Instance.new("Part")
			t.Anchored, t.CanCollide, t.CanQuery, t.CanTouch, t.CastShadow = true, false, false, false, false
			t.Material, t.Color, t.Transparency = Enum.Material.Neon, Color3.fromRGB(255, 214, 150), 0.45
			t.Size, t.CFrame = Vector3.new(0.05, 0.05, len), CFrame.lookAt((from + to) / 2, to)
			t.Parent = effects
			Debris:AddItem(t, 0.06)
		end
	end
end

-- ---------- shooting ----------
local spreadKick = 0 -- widens the crosshair
local function fire()
	local char, root = body()
	local it, now = weapon(), os.clock()
	if not char or not root or not it or attr("phase") ~= "play" or char:GetAttribute("air") ~= "ground" or now < nextShot or now < reloadUntil then
		return
	end
	local w = Config.WEAPONS[it.id]
	if not w.auto and not fresh then
		return
	end
	fresh = false
	if it.ammo <= 0 then
		reloadUntil = now + w.reload
		Hud.progress("Reloading", w.reload)
		act:FireServer("Reload")
		Sfx.play("reload", 0.6)
		return
	end
	nextShot = now + w.rate
	it.ammo -= 1
	local cam = workspace.CurrentCamera.CFrame
	local params = RaycastParams.new()
	params.FilterDescendantsInstances = { char, lootFolder, effects }
	local reach = w.range * 2.5
	local head = (char:FindFirstChild("Head") :: BasePart).Position
	-- aim where the crosshair points, starting level with the character so cover behind it is ignored
	local start = cam.Position + cam.LookVector * math.max(0, (head - cam.Position):Dot(cam.LookVector))
	local aimed = workspace:Raycast(start, cam.LookVector * reach, params)
	local dir = ((if aimed then aimed.Position else start + cam.LookVector * reach) - head).Unit
	local spread = w.spread * (if aiming then 0.45 else 1) * (if root.AssemblyLinearVelocity.Magnitude > 18 then 1.6 elseif crouched then 0.75 else 1)
	if w.type == "shotgun" then
		spread = w.spread
	end
	local shots, ends = {}, {}
	for i = 1, w.pellets do
		local d = (dir + rng:NextUnitVector() * rng:NextNumber() * spread).Unit
		local hit = workspace:Raycast(head, d * reach, params)
		local at = if hit then hit.Position else head + d * reach
		shots[i], ends[i] = { at, if hit and hit.Instance:IsDescendantOf(fighters) then hit.Instance else nil }, at
	end
	act:FireServer("Fire", shots)
	shotFx(char, ends, w.type)
	spreadKick = math.min(spreadKick + 4, 16)
	kick += if w.type == "sniper" then 0.05 elseif w.type == "shotgun" then 0.035 else 0.007
end

local function reload()
	local it = weapon()
	if it and it.ammo < Config.WEAPONS[it.id].mag and os.clock() >= reloadUntil then
		reloadUntil = os.clock() + Config.WEAPONS[it.id].reload
		Hud.progress("Reloading", Config.WEAPONS[it.id].reload)
		act:FireServer("Reload")
		Sfx.play("reload", 0.6)
	end
end

local function selectSlot(i: number)
	if i ~= held and attr("phase") == "play" then
		held, reloadUntil = i, 0
		Hud.progress(nil)
		Hud.inventory(items, held)
		act:FireServer("Slot", i)
	end
end

-- ---------- input ----------
local BEGIN, END = Enum.UserInputState.Begin, Enum.UserInputState.End
local function bind(name: string, touch: string?, fn: (boolean) -> (), ...)
	ContextActionService:BindAction(name, function(_, s)
		if s == BEGIN or s == END or s == Enum.UserInputState.Cancel then
			fn(s == BEGIN)
		end
		return Enum.ContextActionResult.Pass
	end, touch ~= nil, ...)
	if touch then
		ContextActionService:SetTitle(name, touch)
	end
end
bind("Fire", "Fire", function(on)
	firing, fresh = on, on
	local it = items[held]
	if on and it and it.kind == "heal" then
		act:FireServer("Use")
	end
end, Enum.UserInputType.MouseButton1, Enum.KeyCode.ButtonR2)
bind("Aim", "Aim", function(on)
	aiming = on
end, Enum.UserInputType.MouseButton2, Enum.KeyCode.ButtonL2)
bind("Reload", "Reload", function(on)
	if on then
		reload()
	end
end, Enum.KeyCode.R, Enum.KeyCode.ButtonX)
bind("Swap", "Swap", function(on)
	if on then
		selectSlot(held % Config.SLOTS + 1)
	end
end, Enum.KeyCode.ButtonR1)
bind("SwapBack", nil, function(on)
	if on then
		selectSlot((held - 2) % Config.SLOTS + 1)
	end
end, Enum.KeyCode.ButtonL1)
bind("Sprint", nil, function(on)
	sprinting = on
end, Enum.KeyCode.LeftShift, Enum.KeyCode.ButtonL3)
-- crouch toggles; pressed at a sprint it becomes a slide
bind("Crouch", "Crouch", function(on)
	local char, root = body()
	if not on or not char or not root or char:GetAttribute("air") ~= "ground" then
		return
	end
	local v = root.AssemblyLinearVelocity * Vector3.new(1, 0, 1)
	if slideStart then
		slideStart, crouched = nil, false
	elseif sprinting and v.Magnitude > 18 and os.clock() - lastSlide > Config.SLIDE.wait then
		slideStart, slideDir, crouched = os.clock(), v.Unit, true
		Sfx.play("slide", 0.6)
	else
		crouched = not crouched
	end
end, Enum.KeyCode.C, Enum.KeyCode.LeftControl, Enum.KeyCode.ButtonB)
bind("Map", nil, function(on)
	if on then
		Hud.toggleMap()
	end
end, Enum.KeyCode.M, Enum.KeyCode.DPadUp)
bind("Leave", nil, function(on)
	if on and out then
		act:FireServer("Leave")
	end
end, Enum.KeyCode.L, Enum.KeyCode.ButtonSelect)
bind("Drop", nil, function(on)
	if on then
		act:FireServer("Drop")
	end
end, Enum.KeyCode.G, Enum.KeyCode.DPadDown)
for i, key in { Enum.KeyCode.One, Enum.KeyCode.Two, Enum.KeyCode.Three, Enum.KeyCode.Four, Enum.KeyCode.Five } do
	bind("Slot" .. i, nil, function(on)
		if on then
			selectSlot(i)
		end
	end, key)
end

local function look(dx: number, dy: number)
	local s = if aiming then math.clamp(workspace.CurrentCamera.FieldOfView / 75, 0.25, 1) else 1
	yaw -= dx * s
	pitch = math.clamp(pitch - dy * s, -1.35, 1.3)
end
UserInputService.InputChanged:Connect(function(input, processed)
	if input.UserInputType == Enum.UserInputType.MouseMovement then
		look(input.Delta.X * 0.0035, input.Delta.Y * 0.0035)
	elseif input.UserInputType == Enum.UserInputType.MouseWheel and not processed then
		selectSlot((held - 1 - math.sign(input.Position.Z)) % Config.SLOTS + 1)
	elseif input.UserInputType == Enum.UserInputType.Touch and not processed then
		look(input.Delta.X * 0.007, input.Delta.Y * 0.007)
	end
end)
local stick = Vector2.zero
UserInputService.InputChanged:Connect(function(input)
	if input.KeyCode == Enum.KeyCode.Thumbstick2 then
		local v = Vector2.new(input.Position.X, -input.Position.Y)
		stick = if v.Magnitude > 0.15 then v * v.Magnitude else Vector2.zero
	end
end)

-- jump leaves the plane, then opens the parachute; holding the key counts once
local lastJump = 0
UserInputService.JumpRequest:Connect(function()
	local char, now = body(), os.clock()
	crouched = false
	if slideStart then
		slideStart, lastSlide = nil, now
	end
	local again = now - lastJump > 0.3
	lastJump = now
	if char and again then
		local air = char:GetAttribute("air")
		if air == "plane" then
			act:FireServer("Jump")
		elseif air == "falling" then
			act:FireServer("Glide")
		end
	end
end)

-- ---------- falling ----------
local dropRay = RaycastParams.new()
dropRay.FilterDescendantsInstances = { fighters, lootFolder, effects }
local landSent = false
local standHip: number?
-- lowers the body, sets the pace and drives the slide
RunService.PreSimulation:Connect(function()
	local char, root, hum = body()
	if not char or not root or not hum or char:GetAttribute("air") ~= "ground" then
		slideStart, crouched, standHip = nil, false, nil
		return
	end
	standHip = standHip or hum.HipHeight
	local t = if slideStart then os.clock() - slideStart else 0
	if slideStart and t > Config.SLIDE.time then
		slideStart, lastSlide = nil, os.clock()
	end
	local stance = if slideStart then "slide" elseif crouched then "crouch" else "stand"
	if stance ~= sentStance or char:GetAttribute("stance") == nil then
		sentStance = stance
		act:FireServer("Stance", stance)
	end
	local drop = if slideStart then Config.SLIDE.drop elseif crouched then Config.CROUCH.drop else 0
	hum.HipHeight += ((standHip :: number) - drop - hum.HipHeight) * 0.25
	if slideStart then
		local v = slideDir * Config.slideSpeed(t)
		root.AssemblyLinearVelocity = Vector3.new(v.X, root.AssemblyLinearVelocity.Y, v.Z)
	end
end)
RunService.PreSimulation:Connect(function(dt)
	local char, root, hum = body()
	if not char or not root or not hum or char:GetAttribute("air") ~= "falling" or root.Anchored then
		landSent = false
		return
	end
	local below = workspace:Raycast(root.Position, Vector3.new(0, -Config.FALL.openAt, 0), dropRay)
	local height = if below then below.Distance else math.huge
	local open = char:FindFirstChild("Canopy") ~= nil
	if not open and height < Config.FALL.openAt then
		act:FireServer("Glide")
	end
	if height < 5 or root.Position.Y < 0 then
		if not landSent then
			landSent = true
			root.AssemblyLinearVelocity = Vector3.new(0, -10, 0)
			act:FireServer("Land")
			Sfx.play("land", 0.7)
		end
		return
	end
	local F = Config.FALL
	local down, across = if open then F.glide else F.dive, if open then F.glideMove else F.diveMove
	local v = root.AssemblyLinearVelocity
	local want = hum.MoveDirection * across - Vector3.new(0, down, 0)
	-- cancel this frame's gravity, or it adds about 40 to every fall speed
	root.AssemblyLinearVelocity = v:Lerp(want, 1 - math.exp(-5 * dt)) + Vector3.new(0, workspace.Gravity * dt, 0)
end)

-- ---------- scenery driven by match state ----------
local plane = Instance.new("Model")
do
	local function p(size: Vector3, cf: CFrame, color: Color3, shape: Enum.PartType?)
		local x = Instance.new("Part")
		x.Shape = shape or Enum.PartType.Block
		x.Size, x.CFrame, x.Color, x.Material = size, cf, color, Enum.Material.Metal
		x.Anchored, x.CanCollide, x.CanQuery = true, false, false
		x.Parent = plane
		return x
	end
	local hull, dark = Color3.fromRGB(104, 104, 92), Color3.fromRGB(50, 50, 48)
	local long = CFrame.Angles(0, math.pi / 2, 0)
	plane.PrimaryPart = p(Vector3.new(60, 13, 13), long, hull, Enum.PartType.Cylinder)
	p(Vector3.new(13, 13, 13), CFrame.new(0, 0, -30), hull, Enum.PartType.Ball)
	p(Vector3.new(96, 1.4, 12), CFrame.new(0, 6, -4), hull)
	p(Vector3.new(38, 1.2, 8), CFrame.new(0, 14, 30), hull)
	p(Vector3.new(1.4, 16, 10), CFrame.new(0, 9, 28), hull)
	for _, x in { -32, -17, 17, 32 } do
		p(Vector3.new(12, 4, 4), CFrame.new(x, 4.5, -8) * long, dark, Enum.PartType.Cylinder)
	end
	;(plane.PrimaryPart :: BasePart).PivotOffset = long:Inverse()
end

local PANELS = 64
local wall = {}
for i = 1, PANELS do
	local p = Instance.new("Part")
	p.Anchored, p.CanCollide, p.CanQuery, p.CanTouch, p.CastShadow = true, false, false, false, false
	p.Material, p.Color, p.Transparency = Enum.Material.Neon, Color3.fromRGB(196, 92, 58), 0.82
	p.Parent = effects
	wall[i] = p
end
local wallR = -1
local wallC = Vector3.zero
local function drawWall(c: Vector3, r: number)
	if r == wallR and c == wallC then
		return
	end
	wallR, wallC = r, c
	local parts, cfs = {}, {}
	for i, p in wall do
		local a = i / PANELS * 2 * math.pi
		p.Size = Vector3.new(2 * r * math.tan(math.pi / PANELS) + 0.1, 400, 0.3)
		parts[i], cfs[i] = p, CFrame.new(c.X, 150, c.Z) * CFrame.Angles(0, a, 0) * CFrame.new(0, 0, r)
	end
	workspace:BulkMoveTo(parts, cfs, Enum.BulkMoveMode.FireCFrameChanged)
end

-- ---------- aiming down sights ----------
-- a copy of the held gun sits in front of the camera, lined up on its Sight attachment
local view: Model?
local viewOf: Instance?
local function aimView(char: Model?, on: boolean, cam: CFrame)
	local gun = if char then char:FindFirstChild("Held") else nil
	if gun ~= viewOf then
		if view then
			view:Destroy()
		end
		view, viewOf = nil, gun
		if gun then
			local v = gun:Clone() :: Model
			for _, p in v:GetDescendants() do
				if p:IsA("BasePart") then
					p.Anchored, p.CastShadow = true, false
				end
			end
			view = v
		end
	end
	if char then
		for _, p in char:GetDescendants() do
			if p:IsA("BasePart") then
				p.LocalTransparencyModifier = if on then 1 else 0
			end
		end
	end
	local v = view
	if v then
		v.Parent = if on then workspace.CurrentCamera else nil
		local sight = v:FindFirstChild("Sight", true) :: Attachment?
		if on then
			local offset = if sight then v:GetPivot():ToObjectSpace(sight.WorldCFrame).Position else Vector3.new(0, 0.3, 0)
			v:PivotTo(cam * CFrame.new(0, 0, -1.5 + math.min(kick * 4, 0.3)) * CFrame.new(-offset))
		end
	end
end

-- ---------- every frame ----------
local wasAiming = false
local fov, dist, shoulder = 75, 10, 2.2
local function stanceDrop()
	return if slideStart then Config.SLIDE.drop elseif crouched then Config.CROUCH.drop else 0
end
local blur = effect("DepthOfFieldEffect", { FocusDistance = 11, InFocusRadius = 5, FarIntensity = 0.35, NearIntensity = 0, Enabled = false })
local camRay = RaycastParams.new()
camRay.FilterDescendantsInstances = { fighters, lootFolder, effects, lineup }

local myTeam = 0
local function watched(): Model?
	local pick
	for _, m in fighters:GetChildren() do
		if m:GetAttribute("alive") and m:GetAttribute("air") == "ground" then
			if m:GetAttribute("team") == myTeam then -- teammates first
				return m
			end
			pick = pick or m
			if m:GetAttribute("watch") then
				return m
			end
		end
	end
	if pick then
		pick:SetAttribute("watch", true)
	end
	return pick
end

local function mmss(t: number)
	t = math.max(0, math.ceil(t))
	return string.format("%d:%02d", t // 60, t % 60)
end

RunService:BindToRenderStep("Game", Enum.RenderPriority.Camera.Value + 1, function(dt)
	local cam = workspace.CurrentCamera
	local char, root, hum = body()
	local phase, serverNow = attr("phase"), workspace:GetServerTimeNow()
	local air = char and char:GetAttribute("air")
	cam.CameraType = Enum.CameraType.Scriptable
	Lighting.ClockTime = attr("clock") or 15.5
	local mine = player.Character
	local inMenu = mine ~= nil and mine.Parent == lineup or phase == "loading"
	Menu.show(inMenu)
	Hud.show(not inMenu)
	Sfx.scene(if inMenu then "menu" elseif air == "plane" then "plane" elseif air == "falling" then "wind" else "ambience")
	blur.Enabled = inMenu
	if inMenu then
		UserInputService.MouseBehavior, UserInputService.MouseIconEnabled = Enum.MouseBehavior.Default, true
		Menu.update()
		Reticle.show(nil)
		plane.Parent = nil
		cam.FieldOfView = 42
		local stand = if mine then mine:FindFirstChild("HumanoidRootPart") :: BasePart? else nil
		if stand then
			local sway = math.sin(os.clock() * 0.4) * 0.15
			local eye = (stand.CFrame * CFrame.new(1.2 + sway, 1.4, -11.5)).Position
			cam.CFrame = CFrame.lookAt(eye, (stand.CFrame * CFrame.new(2.8, 0.4, 0)).Position)
		else
			cam.CFrame = CFrame.lookAt(Vector3.new(220, 120, 220), Vector3.new(0, 20, 0))
		end
		return
	end
	myTeam = if char then char:GetAttribute("team") or 0 else myTeam
	UserInputService.MouseBehavior = Enum.MouseBehavior.LockCenter
	UserInputService.MouseIconEnabled = false
	look(stick.X * dt * 3, stick.Y * dt * 2.2)
	if firing then
		fire()
	end

	-- camera
	local it = weapon()
	local ads = aiming and it ~= nil and root ~= nil and air ~= "plane"
	local focus: Vector3
	local wantDist, wantFov, wantShoulder = 10, 75, 2.2
	local planePos = if attr("planeStart") then Config.planeAt(attr("planeFrom"), attr("planeDir"), serverNow - attr("planeStart")) else Vector3.zero
	if air == "plane" then
		focus, wantDist, wantShoulder = planePos, 90, 0
	elseif root and air == "falling" then
		focus, wantDist, wantShoulder = root.Position + Vector3.new(0, 4, 0), 24, 0
	elseif root then
		focus = root.Position + Vector3.new(0, 2.3, 0)
		if stanceDrop() > 0 then
			focus -= Vector3.new(0, 0.5, 0)
		end
		if ads and it then
			wantDist, wantFov, wantShoulder = 0, Config.WEAPONS[it.id].zoom, 0
		elseif sprinting then
			wantFov = 80
		end
	else
		local m = watched()
		focus = if m then m:GetPivot().Position + Vector3.new(0, 3, 0) else Vector3.new(0, 90, 0)
		wantDist = if m then 14 else 160
	end
	local k = 1 - math.exp(-dt * 14)
	fov += (wantFov - fov) * k
	dist += (wantDist - dist) * k
	shoulder += (wantShoulder - shoulder) * k
	kick *= math.exp(-dt * 9)
	local rot = CFrame.fromEulerAnglesYXZ(math.clamp(pitch + kick, -1.4, 1.4), yaw, 0)
	local down = ads and dist < 2.5 -- the camera has reached the sights
	local offset = rot:VectorToWorldSpace(Vector3.new(shoulder, 0.4, dist))
	local block = if down then nil else workspace:Raycast(focus, offset, camRay)
	cam.CFrame = rot + focus + (if down then Vector3.zero elseif block then offset.Unit * math.max(0.5, block.Distance - 0.6) else offset)
	local scoped = down and it ~= nil and Reticle.scoped(it.id)
	if down or wasAiming or viewOf ~= (if char then char:FindFirstChild("Held") else nil) then
		aimView(char, down, cam.CFrame)
		if view and scoped then
			view.Parent = nil
		end
	end
	wasAiming = down
	Reticle.show(if down and it then it.id else nil)
	cam.FieldOfView = fov
	cam.Focus = CFrame.new(focus)

	-- body faces the crosshair unless sprinting
	if root and hum and air == "ground" then
		local run = sprinting and not aiming and not firing
		if run and crouched and not slideStart and hum.MoveDirection.Magnitude > 0 and sentStance == "crouch" then
			crouched = false -- sprinting stands you up
		end
		hum.WalkSpeed = if crouched then Config.CROUCH.speed elseif run then Config.SPRINT elseif ads then Config.WALK * 0.6 else Config.WALK
		hum.AutoRotate = run or it == nil
		if not hum.AutoRotate then
			root.CFrame = CFrame.new(root.Position) * CFrame.Angles(0, yaw, 0)
		end
	end

	-- plane and zone
	local flying = phase == "play" and attr("planeStart") and serverNow - attr("planeStart") < Config.PLANE.length / Config.PLANE.speed + 1
	plane.Parent = if flying then effects else nil
	if flying then
		plane:PivotTo(CFrame.lookAt(planePos, planePos + attr("planeDir")))
	end
	local c, r = attr("center") or Vector3.zero, attr("radius") or Config.START_RADIUS
	drawWall(c, r)
	spreadKick *= math.exp(-dt * 8)

	-- hud
	Hud.fighting(root ~= nil and phase == "play")
	Hud.crosshair(it ~= nil and air == "ground" and root ~= nil and not down, 9 + spreadKick + (if root and root.AssemblyLinearVelocity.Magnitude > 10 then 5 else 0) - (if crouched then 3 else 0))
	Hud.team(fighters, myTeam, char, attr("mode") ~= "solos")
	if hum and char then
		Hud.vitals(hum.Health, char:GetAttribute("shield") or 0)
	end
	Hud.kills(if char then char:GetAttribute("kills") else nil)
	Hud.ammo(if it then `{Config.WEAPONS[it.id].name}   {it.ammo} / {Config.WEAPONS[it.id].mag}` else "")
	Hud.map(if air == "plane" then planePos elseif root then root.Position else focus, yaw, c, r, attr("next") or c, attr("nextRadius") or r)
	if phase == "play" then
		local wait = (attr("closeAt") or 0) - serverNow
		local teams = if attr("mode") == "solos" then "" else `{attr("teams") or 0} teams   ·   `
		Hud.status(`{teams}{attr("alive") or 0} left   ·   ` .. (if wait > 0 then "Zone closes in " .. mmss(wait) else "Zone is closing"))
	elseif phase == "over" then
		Hud.status("Back to the lobby in " .. mmss(attr("ends") - serverNow))
	else
		Hud.status("Boarding the plane")
	end
	if air == "plane" and flying then
		Hud.banner("Pick your landing spot", if UserInputService.TouchEnabled then "Tap jump to drop" else "Space to jump, Space again to open the parachute", 0.2)
	end
end)

-- ---------- news from the server ----------
fx.OnClientEvent:Connect(function(kind, ...)
	local a, b, c, d, e, f = ...
	if kind == "Inv" then
		if #a > 0 and b == held then
			Sfx.play("pickup", 0.35)
		end
		items, held = a, b
		if not (weapon() and os.clock() < reloadUntil) then
			reloadUntil = 0
		end
		Hud.inventory(items, held)
	elseif kind == "Shot" then
		shotFx(a, b, c)
	elseif kind == "Hit" then
		Hud.hit(c, f)
		Hud.damage(a, b, if c then Color3.fromRGB(240, 200, 90) elseif d then Color3.fromRGB(130, 186, 220) else Color3.fromRGB(236, 224, 200))
		Sfx.play(if f then "kill" elseif e then "shieldbreak" elseif c then "headshot" else "hit", 0.6)
	elseif kind == "Hurt" then
		Hud.hurt()
	elseif kind == "Using" then
		Sfx.play("heal", 0.5)
		Hud.progress(b, a)
	elseif kind == "Kill" then
		Hud.feed(a, b, a == player.DisplayName)
	elseif kind == "Out" then
		out, firing, aiming = true, false, false
		Hud.progress(nil)
		Hud.banner("You placed #" .. a, `{b} eliminations   ·   taken out by {c}   ·   L to leave`, 8)

	end
end)

local function phaseChanged()
	local phase = attr("phase")
	if phase == "boarding" then
		items, held, out, crouched, slideStart = {}, 1, false, false, nil
		pitch = -0.25
		Hud.inventory(items, held)
		Hud.progress(nil)
	elseif phase == "play" then
		local d = attr("planeDir")
		yaw = math.atan2(-d.X, -d.Z)
	elseif phase == "over" then
		local w = attr("winner")
		if w ~= 0 and w == myTeam then
			Sfx.play("win", 0.8)
			Hud.banner(if attr("mode") == "solos" then "Last one standing" else "Last team standing", "You win", Config.END_TIME)
		elseif w ~= 0 and not out then
			Hud.banner("Match over", nil, Config.END_TIME)
		end
	elseif phase == "menu" then
		Hud.banner("")
	end
end
state:GetAttributeChangedSignal("phase"):Connect(phaseChanged)
task.spawn(function()
	local map = workspace:WaitForChild("Map")
	while attr("phase") == "loading" do
		task.wait(0.2)
	end
	Hud.drawMap(map)
	phaseChanged()
end)
