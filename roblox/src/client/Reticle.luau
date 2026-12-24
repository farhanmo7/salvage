-- One reticle per gun, shown while aiming. Scoped rifles also black out the edges like a real tube.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Config = require(ReplicatedStorage:WaitForChild("Shared"):WaitForChild("Config"))
local Reticle = {}

local RED, AMBER, INK = Color3.fromRGB(255, 70, 48), Color3.fromRGB(255, 176, 66), Color3.fromRGB(12, 12, 12)
local GREEN = Color3.fromRGB(120, 230, 120)

local function frame(parent: Instance, x: number, y: number, w: number, h: number, color: Color3, rot: number?)
	local f = Instance.new("Frame")
	f.AnchorPoint, f.Position, f.Size = Vector2.new(0.5, 0.5), UDim2.new(0.5, x, 0.5, y), UDim2.fromOffset(w, h)
	f.BackgroundColor3, f.BorderSizePixel, f.Rotation = color, 0, rot or 0
	f.Parent = parent
	return f
end
local function dot(p: Instance, x: number, y: number, d: number, color: Color3)
	Instance.new("UICorner", frame(p, x, y, d, d, color)).CornerRadius = UDim.new(1, 0)
end
local function circle(p: Instance, d: number, thick: number, color: Color3)
	local f = frame(p, 0, 0, d, d, color)
	f.BackgroundTransparency = 1
	Instance.new("UICorner", f).CornerRadius = UDim.new(1, 0)
	local s = Instance.new("UIStroke")
	s.Thickness, s.Color, s.Parent = thick, color, f
end
local function chevron(p: Instance, y: number, size: number, color: Color3)
	frame(p, -size * 0.35, y + size * 0.35, 2, size, color, 45)
	frame(p, size * 0.35, y + size * 0.35, 2, size, color, -45)
end
-- black tube with a round hole; the thick ring reaches the corners of the square
local function tube(p: Instance, scale: number)
	local hole = Instance.new("Frame")
	hole.AnchorPoint, hole.Position, hole.Size = Vector2.new(0.5, 0.5), UDim2.fromScale(0.5, 0.5), UDim2.fromScale(scale, scale)
	hole.SizeConstraint, hole.BackgroundTransparency = Enum.SizeConstraint.RelativeYY, 1
	hole.Parent = p
	Instance.new("UICorner", hole).CornerRadius = UDim.new(1, 0)
	local ring = Instance.new("UIStroke")
	ring.Color, ring.Parent = INK, hole
	local sides = {}
	for i = 1, 4 do
		sides[i] = Instance.new("Frame")
		sides[i].BackgroundColor3, sides[i].BorderSizePixel, sides[i].Parent = INK, 0, p
	end
	local function fit()
		local s, full = hole.AbsoluteSize.Y, (p :: Frame).AbsoluteSize
		ring.Thickness = math.ceil(s * 0.22)
		local x, y = math.ceil((full.X - s) / 2) + 1, math.ceil((full.Y - s) / 2) + 1
		sides[1].Size, sides[2].Size = UDim2.new(0, x, 1, 0), UDim2.new(0, x, 1, 0)
		sides[2].Position = UDim2.new(1, -x, 0, 0)
		sides[3].Size, sides[4].Size = UDim2.new(1, 0, 0, y), UDim2.new(1, 0, 0, y)
		sides[4].Position = UDim2.new(0, 0, 1, -y)
	end
	hole:GetPropertyChangedSignal("AbsoluteSize"):Connect(fit)
	fit()
end

local DRAW = {
	iron = function(p)
		dot(p, 0, 0, 4, Color3.new(1, 1, 1))
	end,
	notch = function(p)
		dot(p, 0, 0, 5, AMBER)
		frame(p, -14, 0, 10, 2, AMBER)
		frame(p, 14, 0, 10, 2, AMBER)
	end,
	dot = function(p)
		dot(p, 0, 0, 6, RED)
	end,
	holo = function(p)
		circle(p, 58, 2, RED)
		dot(p, 0, 0, 4, RED)
		for i, o in { { 0, -33 }, { 33, 0 }, { 0, 33 }, { -33, 0 } } do
			frame(p, o[1], o[2], if i % 2 == 0 then 9 else 2, if i % 2 == 0 then 2 else 9, RED)
		end
	end,
	chevron = function(p)
		chevron(p, 0, 13, RED)
	end,
	acog = function(p)
		chevron(p, 0, 15, RED)
		for i = 1, 4 do -- drop marks
			frame(p, 0, 18 + i * 16, 26 - i * 4, 2, RED)
		end
		frame(p, 0, 52, 2, 66, RED)
	end,
	ring = function(p)
		circle(p, 74, 2, AMBER)
		dot(p, 0, 0, 3, AMBER)
	end,
	delta = function(p)
		chevron(p, -4, 20, GREEN)
		frame(p, 0, 11, 28, 2, GREEN)
	end,
	mildot = function(p)
		tube(p, 0.86)
		frame(p, 0, 0, 2000, 1, INK).Size = UDim2.new(1, 0, 0, 1)
		frame(p, 0, 0, 1, 2000, INK).Size = UDim2.new(0, 1, 1, 0)
		for i = -5, 5 do
			if i ~= 0 then
				dot(p, i * 38, 0, 5, INK)
				dot(p, 0, i * 38, 5, INK)
			end
		end
	end,
	range = function(p)
		tube(p, 0.92)
		for _, side in { -1, 1 } do
			local bar = frame(p, 0, 0, 0, 4, INK)
			bar.AnchorPoint, bar.Size = Vector2.new(if side < 0 then 1 else 0, 0.5), UDim2.new(0.5, -120, 0, 4)
			bar.Position = UDim2.new(0.5, side * 120, 0.5, 0)
			frame(p, side * 66, 0, 100, 1, INK)
		end
		dot(p, 0, 0, 5, RED)
		for i = 1, 6 do
			frame(p, 0, i * 30, 64 - i * 8, 2, INK)
		end
		frame(p, 0, 100, 1, 190, INK)
	end,
}

local sights = {}
function Reticle.init(gui: ScreenGui)
	for id, w in Config.WEAPONS do
		local holder = Instance.new("Frame")
		holder.Size, holder.BackgroundTransparency, holder.Visible, holder.ZIndex, holder.Name = UDim2.fromScale(1, 1), 1, false, 0, id
		holder.Parent = gui
		DRAW[w.sight](holder)
		sights[id] = holder
	end
end
function Reticle.show(id: string?)
	for k, f in sights do
		f.Visible = k == id
	end
end
function Reticle.scoped(id: string)
	return Config.WEAPONS[id].type == "sniper"
end

return Reticle
