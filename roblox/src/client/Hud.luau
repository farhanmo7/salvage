-- All on-screen UI, in the dark brown and beige palette.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local TweenService = game:GetService("TweenService")
local Players = game:GetService("Players")
local Config = require(ReplicatedStorage:WaitForChild("Shared"):WaitForChild("Config"))

local Hud = {}

local BROWN, BEIGE, SAND = Color3.fromRGB(38, 28, 21), Color3.fromRGB(236, 224, 200), Color3.fromRGB(190, 160, 116)
local RED, BLUE = Color3.fromRGB(196, 74, 56), Color3.fromRGB(104, 160, 198)
local FONT, BOLD = Font.fromEnum(Enum.Font.GothamMedium), Font.fromEnum(Enum.Font.GothamBold)
local MAP_SPAN = 2100

local gui = Instance.new("ScreenGui")
gui.Name, gui.ResetOnSpawn, gui.IgnoreGuiInset = "Hud", false, true
gui.Parent = Players.LocalPlayer:WaitForChild("PlayerGui")

Hud.gui = gui
local function new(class: string, parent: Instance, props): any
	local i = Instance.new(class) :: any
	if i:IsA("GuiObject") then
		i.BorderSizePixel, i.BackgroundColor3 = 0, BROWN
		if i:IsA("TextLabel") then
			i.BackgroundTransparency, i.TextColor3, i.FontFace, i.TextSize = 1, BEIGE, FONT, 16
		end
	end
	for k, v in props do
		i[k] = v
	end
	i.Parent = parent
	return i
end
local function round(parent: Instance, px: number)
	new("UICorner", parent, { CornerRadius = UDim.new(0, px) })
end

-- health and shield, bottom left
local vitals = new("Frame", gui, { Position = UDim2.new(0, 24, 1, -24), AnchorPoint = Vector2.new(0, 1), Size = UDim2.fromOffset(300, 58), BackgroundTransparency = 0.25 })
round(vitals, 6)
local function bar(y: number, h: number, color: Color3)
	local back = new("Frame", vitals, { Position = UDim2.fromOffset(10, y), Size = UDim2.new(1, -56, 0, h), BackgroundColor3 = Color3.fromRGB(70, 54, 42) })
	local fill = new("Frame", back, { Size = UDim2.fromScale(1, 1), BackgroundColor3 = color })
	round(back, 3)
	round(fill, 3)
	local num = new("TextLabel", vitals, { Position = UDim2.new(1, -42, 0, y - 4), Size = UDim2.fromOffset(34, h + 8), FontFace = BOLD, TextXAlignment = Enum.TextXAlignment.Right })
	return fill, num
end
local shBar, shNum = bar(11, 12, BLUE)
local hpBar, hpNum = bar(31, 16, BEIGE)
function Hud.vitals(hp: number, sh: number)
	hpBar.Size, shBar.Size = UDim2.fromScale(hp / 100, 1), UDim2.fromScale(sh / 100, 1)
	hpBar.BackgroundColor3 = if hp <= 30 then RED else BEIGE
	hpNum.Text, shNum.Text = tostring(math.ceil(hp)), tostring(math.ceil(sh))
end

-- inventory slots and ammo, bottom right
local bag = new("Frame", gui, { Position = UDim2.new(1, -24, 1, -24), AnchorPoint = Vector2.new(1, 1), Size = UDim2.fromOffset(5 * 78 - 6, 58), BackgroundTransparency = 1 })
local slots = {}
for i = 1, Config.SLOTS do
	local s = new("Frame", bag, { Position = UDim2.fromOffset((i - 1) * 78, 0), Size = UDim2.fromOffset(72, 58), BackgroundTransparency = 0.25 })
	round(s, 6)
	slots[i] = {
		frame = s,
		stroke = new("UIStroke", s, { Color = BEIGE, Thickness = 2, Enabled = false }),
		name = new("TextLabel", s, { Position = UDim2.fromOffset(4, 14), Size = UDim2.new(1, -8, 1, -22), TextSize = 12, TextWrapped = true }),
		key = new("TextLabel", s, { Position = UDim2.fromOffset(5, 2), Size = UDim2.fromOffset(12, 12), TextSize = 11, Text = tostring(i), TextTransparency = 0.4 }),
		tier = new("Frame", s, { Position = UDim2.new(0, 6, 1, -5), Size = UDim2.new(1, -12, 0, 3), Visible = false }),
	}
end
local ammo = new("TextLabel", gui, { Position = UDim2.new(1, -24, 1, -92), AnchorPoint = Vector2.new(1, 1), Size = UDim2.fromOffset(380, 34), FontFace = BOLD, TextSize = 28, TextXAlignment = Enum.TextXAlignment.Right, Text = "" })
function Hud.inventory(items, held: number)
	for i, s in slots do
		local it = items[i]
		s.stroke.Enabled = i == held
		s.tier.Visible = it and true or false
		s.name.Text = ""
		if it then
			s.name.Text = if it.kind == "weapon" then Config.WEAPONS[it.id].name else Config.itemName(it)
			s.tier.BackgroundColor3 = Config.TIERS[it.tier].color
		end
	end
end
function Hud.ammo(text: string)
	ammo.Text = text
end

-- match status, top centre
local top = new("Frame", gui, { Position = UDim2.new(0.5, 0, 0, 16), AnchorPoint = Vector2.new(0.5, 0), Size = UDim2.fromOffset(340, 34), BackgroundTransparency = 0.25 })
round(top, 6)
local topText = new("TextLabel", top, { Size = UDim2.fromScale(1, 1) })
function Hud.status(text: string)
	topText.Text = text
	top.Visible = text ~= ""
end

local banner = new("TextLabel", gui, { Position = UDim2.fromScale(0.5, 0.22), AnchorPoint = Vector2.new(0.5, 0.5), Size = UDim2.fromOffset(900, 44), FontFace = BOLD, TextSize = 34, Text = "" })
local sub = new("TextLabel", gui, { Position = UDim2.new(0.5, 0, 0.22, 36), AnchorPoint = Vector2.new(0.5, 0.5), Size = UDim2.fromOffset(900, 26), TextSize = 18, Text = "" })
for _, l in { banner, sub } do
	new("UIStroke", l, { Color = BROWN, Thickness = 1.5, Transparency = 0.3 })
end
local bannerId = 0
function Hud.banner(text: string, detail: string?, time: number?)
	bannerId += 1
	local id = bannerId
	banner.Text, sub.Text = text, detail or ""
	if time then
		task.delay(time, function()
			if id == bannerId then
				banner.Text, sub.Text = "", ""
			end
		end)
	end
end

-- eliminations, right side
local feed = new("Frame", gui, { Position = UDim2.new(1, -24, 0, 16), AnchorPoint = Vector2.new(1, 0), Size = UDim2.fromOffset(320, 160), BackgroundTransparency = 1 })
new("UIListLayout", feed, { Padding = UDim.new(0, 3), HorizontalAlignment = Enum.HorizontalAlignment.Right })
function Hud.feed(by: string, who: string, mine: boolean)
	local l = new("TextLabel", feed, { AutomaticSize = Enum.AutomaticSize.X, Size = UDim2.fromOffset(0, 24), TextSize = 14, BackgroundTransparency = 0.35, Text = `{by}  eliminated  {who}`, TextColor3 = if mine then SAND else BEIGE })
	new("UIPadding", l, { PaddingLeft = UDim.new(0, 8), PaddingRight = UDim.new(0, 8) })
	round(l, 4)
	task.delay(6, l.Destroy, l)
end

-- crosshair and hit marker
local cross = new("Frame", gui, { Position = UDim2.fromScale(0.5, 0.5), Size = UDim2.new(), BackgroundTransparency = 1 })
local arms = {}
for i, d in { Vector2.new(1, 0), Vector2.new(-1, 0), Vector2.new(0, 1), Vector2.new(0, -1) } do
	arms[i] = { d = d, f = new("Frame", cross, { AnchorPoint = Vector2.new(0.5, 0.5), Size = if d.X ~= 0 then UDim2.fromOffset(9, 2) else UDim2.fromOffset(2, 9), BackgroundColor3 = BEIGE }) }
end
local mark = new("TextLabel", gui, { Position = UDim2.fromScale(0.5, 0.5), AnchorPoint = Vector2.new(0.5, 0.5), Size = UDim2.fromOffset(40, 40), Text = "✕", TextSize = 26, TextTransparency = 1 })
function Hud.crosshair(show: boolean, gap: number)
	cross.Visible = show
	for _, a in arms do
		a.f.Position = UDim2.fromOffset(a.d.X * gap, a.d.Y * gap)
	end
end
function Hud.hit(head: boolean, kill: boolean)
	mark.TextColor3 = if kill then RED elseif head then Color3.fromRGB(240, 200, 90) else BEIGE
	mark.TextTransparency = 0
	TweenService:Create(mark, TweenInfo.new(0.35), { TextTransparency = 1 }):Play()
end

-- damage on one target stacks into a single number while you keep hitting it
local numbers = {}
function Hud.damage(model: Model, n: number, color: Color3)
	local head = model:FindFirstChild("Head")
	if not head then
		return
	end
	local e = numbers[model]
	if not e then
		local b = new("BillboardGui", gui, { Adornee = head, Size = UDim2.fromOffset(120, 40), StudsOffset = Vector3.new(1.6, 1.8, 0), AlwaysOnTop = true })
		e = { total = 0, gui = b, id = 0, label = new("TextLabel", b, { Size = UDim2.fromScale(1, 1), FontFace = BOLD, TextSize = 26 }) }
		new("UIStroke", e.label, { Color = BROWN, Thickness = 1.5 })
		numbers[model] = e
	end
	e.total += n
	e.id += 1
	local id = e.id
	e.label.Text, e.label.TextColor3 = tostring(e.total), color
	task.delay(1, function()
		if e.id == id then
			numbers[model] = nil
			e.gui:Destroy()
		end
	end)
end

local flash = new("Frame", gui, { Size = UDim2.fromScale(1, 1), BackgroundColor3 = RED, BackgroundTransparency = 1, ZIndex = 0 })
function Hud.hurt()
	flash.BackgroundTransparency = 0.72
	TweenService:Create(flash, TweenInfo.new(0.4), { BackgroundTransparency = 1 }):Play()
end

local using = new("Frame", gui, { Position = UDim2.fromScale(0.5, 0.62), AnchorPoint = Vector2.new(0.5, 0.5), Size = UDim2.fromOffset(220, 30), BackgroundTransparency = 0.25, Visible = false })
round(using, 5)
local usingFill = new("Frame", using, { Size = UDim2.fromScale(0, 1), BackgroundColor3 = SAND, BackgroundTransparency = 0.3 })
round(usingFill, 5)
local usingText = new("TextLabel", using, { Size = UDim2.fromScale(1, 1), TextSize = 14 })
local useTween: Tween?
function Hud.progress(text: string?, time: number?)
	if useTween then
		useTween:Cancel()
	end
	using.Visible = text ~= nil
	if text and time then
		usingText.Text, usingFill.Size = text, UDim2.fromScale(0, 1)
		local t = TweenService:Create(usingFill, TweenInfo.new(time, Enum.EasingStyle.Linear), { Size = UDim2.fromScale(1, 1) })
		useTween = t
		t.Completed:Connect(function(s)
			if s == Enum.PlaybackState.Completed then
				using.Visible = false
			end
		end)
		t:Play()
	end
end

-- map: small in the corner, large on M
local map = new("Frame", gui, { Position = UDim2.fromOffset(24, 24), Size = UDim2.fromOffset(190, 190), BackgroundColor3 = Color3.fromRGB(92, 88, 62), BackgroundTransparency = 0.1, ClipsDescendants = true })
round(map, 6)
new("UIStroke", map, { Color = BROWN, Thickness = 2 })
local function place(f, pos: Vector3)
	f.Position = UDim2.fromScale(0.5 + pos.X / MAP_SPAN, 0.5 + pos.Z / MAP_SPAN)
end
local function ring(color: Color3)
	local f = new("Frame", map, { AnchorPoint = Vector2.new(0.5, 0.5), BackgroundTransparency = 1, ZIndex = 3 })
	new("UICorner", f, { CornerRadius = UDim.new(1, 0) })
	new("UIStroke", f, { Color = color, Thickness = 1.5 })
	return f
end
local now, nextRing = ring(RED), ring(BEIGE)
local me = new("TextLabel", map, { AnchorPoint = Vector2.new(0.5, 0.5), Size = UDim2.fromOffset(16, 16), Text = "▲", TextSize = 14, TextColor3 = Color3.new(1, 1, 1), ZIndex = 5 })
local labels = {}
function Hud.drawMap(folder: Instance)
	for _, m in folder:GetChildren() do
		if m.Name == "Building" then
			local f = new("Frame", map, { AnchorPoint = Vector2.new(0.5, 0.5), Size = UDim2.fromScale(m:GetAttribute("w") :: number / MAP_SPAN, m:GetAttribute("d") :: number / MAP_SPAN), Rotation = -math.deg(m:GetAttribute("yaw") :: number), BackgroundColor3 = Color3.fromRGB(196, 178, 146) })
			place(f, Vector3.new(m:GetAttribute("x") :: number, 0, m:GetAttribute("z") :: number))
		end
	end
	for name, pos in { ["Ashford"] = Vector3.new(0, 0, -240), ["The Yard"] = Vector3.new(560, 0, -640), ["Radio Hill"] = Vector3.new(-540, 0, -640), ["Saltflats"] = Vector3.new(-560, 0, 330), ["Dry Dock"] = Vector3.new(560, 0, 380) } do
		local l = new("TextLabel", map, { AnchorPoint = Vector2.new(0.5, 0.5), Size = UDim2.fromOffset(120, 16), Text = name, TextSize = 14, FontFace = BOLD, ZIndex = 4, Visible = false })
		place(l, pos)
		table.insert(labels, l)
	end
end
local big = false
function Hud.toggleMap()
	big = not big
	map.AnchorPoint = if big then Vector2.new(0.5, 0.5) else Vector2.zero
	map.Position = if big then UDim2.fromScale(0.5, 0.5) else UDim2.fromOffset(24, 24)
	map.Size = if big then UDim2.fromOffset(620, 620) else UDim2.fromOffset(190, 190)
	for _, l in labels do
		l.Visible = big
	end
end
function Hud.map(pos: Vector3, yaw: number, c: Vector3, r: number, nc: Vector3, nr: number)
	place(me, pos)
	me.Rotation = -math.deg(yaw)
	place(now, c)
	now.Size = UDim2.fromScale(2 * r / MAP_SPAN, 2 * r / MAP_SPAN)
	place(nextRing, nc)
	nextRing.Size = UDim2.fromScale(2 * nr / MAP_SPAN, 2 * nr / MAP_SPAN)
end

function Hud.fighting(on: boolean)
	vitals.Visible, bag.Visible, ammo.Visible = on, on, on
end

function Hud.show(on: boolean)
	gui.Enabled = on
end

local kills = new("TextLabel", gui, { Position = UDim2.new(0.5, 182, 0, 16), Size = UDim2.fromOffset(90, 34), BackgroundTransparency = 0.25, FontFace = BOLD, Visible = false })
round(kills, 6)
function Hud.kills(n: number?)
	kills.Visible = n ~= nil
	kills.Text = (n or 0) .. (if n == 1 then " kill" else " kills")
end

-- name tags over teammates, visible through walls
local tags = {}
function Hud.team(folder: Instance, team: number, me: Model?, on: boolean)
	for m, t in tags do
		if not on or m.Parent ~= folder or not m:GetAttribute("alive") or m:GetAttribute("team") ~= team then
			t:Destroy()
			tags[m] = nil
		end
	end
	if not on then
		return
	end
	for _, m in folder:GetChildren() do
		if m ~= me and not tags[m] and m:GetAttribute("team") == team and m:GetAttribute("alive") and m:FindFirstChild("Head") then
			local b = new("BillboardGui", gui, { Adornee = m:FindFirstChild("Head"), Size = UDim2.fromOffset(120, 34), StudsOffsetWorldSpace = Vector3.new(0, 2.2, 0), AlwaysOnTop = true })
			new("UIStroke", new("TextLabel", b, { Size = UDim2.fromScale(1, 1), Text = m.Name .. "\n▼", TextSize = 13, FontFace = BOLD, TextColor3 = Color3.fromRGB(150, 210, 130) }), { Color = BROWN, Thickness = 1 })
			tags[m] = b
		end
	end
end

return Hud
