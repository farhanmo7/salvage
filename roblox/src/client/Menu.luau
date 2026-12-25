-- Lobby menu: pick a mode, ready up, wait for the countdown.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local GuiService = game:GetService("GuiService")
local UserInputService = game:GetService("UserInputService")
local Players = game:GetService("Players")
local Config = require(ReplicatedStorage:WaitForChild("Shared"):WaitForChild("Config"))
local act = ReplicatedStorage:WaitForChild("Act") :: RemoteEvent
local state = ReplicatedStorage:WaitForChild("MatchState")
local player = Players.LocalPlayer
local Menu = {}

local BROWN, BEIGE, SAND = Color3.fromRGB(38, 28, 21), Color3.fromRGB(236, 224, 200), Color3.fromRGB(190, 160, 116)
local FONT, BOLD = Font.fromEnum(Enum.Font.GothamMedium), Font.fromEnum(Enum.Font.GothamBold)

local gui = Instance.new("ScreenGui")
gui.Name, gui.ResetOnSpawn, gui.IgnoreGuiInset, gui.Enabled = "Menu", false, true, false
gui.Parent = player:WaitForChild("PlayerGui")
local fit = Instance.new("UIScale", gui)

local function text(class: string, parent: Instance, pos: UDim2, size: UDim2, words: string, px: number, bold: boolean?): any
	local l = Instance.new(class) :: any
	l.Position, l.Size, l.Text, l.TextSize = pos, size, words, px
	l.FontFace, l.TextColor3, l.BorderSizePixel, l.BackgroundColor3 = if bold then BOLD else FONT, BEIGE, 0, BROWN
	l.BackgroundTransparency = if class == "TextButton" then 0.2 else 1
	l.TextXAlignment = Enum.TextXAlignment.Left
	l.Parent = parent
	return l
end
local function corner(o: Instance)
	Instance.new("UICorner", o).CornerRadius = UDim.new(0, 6)
end

local shade = Instance.new("Frame")
shade.Size, shade.BackgroundColor3, shade.BorderSizePixel, shade.Parent = UDim2.fromScale(0.55, 1), Color3.fromRGB(20, 14, 10), 0, gui
local fade = Instance.new("UIGradient")
fade.Transparency, fade.Parent = NumberSequence.new(0.15, 1), shade

local panel = Instance.new("Frame")
panel.AnchorPoint, panel.Position, panel.Size = Vector2.new(0, 0.5), UDim2.new(0, 64, 0.5, 0), UDim2.fromOffset(420, 520)
panel.BackgroundTransparency, panel.Parent = 1, gui
text("TextLabel", panel, UDim2.fromOffset(0, 0), UDim2.new(1, 0, 0, 56), "Salvage Hour", 52, true)
text("TextLabel", panel, UDim2.fromOffset(2, 60), UDim2.new(1, 0, 0, 24), "50 drop in. Last team standing wins.", 17)

local cards = {}
for i, mode in Config.MODES do
	local b = text("TextButton", panel, UDim2.fromOffset((i - 1) % 2 * 206, 116 + (i - 1) // 2 * 88), UDim2.fromOffset(196, 78), "", 16)
	corner(b)
	local stroke = Instance.new("UIStroke")
	stroke.Color, stroke.Thickness, stroke.ApplyStrokeMode, stroke.Parent = BEIGE, 2, Enum.ApplyStrokeMode.Border, b
	text("TextLabel", b, UDim2.fromOffset(14, 12), UDim2.new(1, -20, 0, 26), mode.name, 23, true)
	local detail = text("TextLabel", b, UDim2.fromOffset(14, 42), UDim2.new(1, -20, 0, 20), "", 14)
	b.Activated:Connect(function()
		act:FireServer("Mode", mode.id)
	end)
	cards[mode.id] = { stroke = stroke, detail = detail, mode = mode, button = b }
end

local ready = text("TextButton", panel, UDim2.fromOffset(0, 306), UDim2.fromOffset(402, 68), "Ready up", 26, true)
ready.TextXAlignment, ready.BackgroundTransparency = Enum.TextXAlignment.Center, 0
corner(ready)
local info = text("TextLabel", panel, UDim2.fromOffset(2, 388), UDim2.new(1, 0, 0, 48), "", 16)
info.TextWrapped, info.TextYAlignment = true, Enum.TextYAlignment.Top

ready.Activated:Connect(function()
	act:FireServer("Ready", not player:GetAttribute("ready"))
end)

function Menu.update()
	local mine = player:GetAttribute("mode") or "solos"
	local on = player:GetAttribute("ready") == true
	fit.Scale = math.clamp(workspace.CurrentCamera.ViewportSize.Y / 760, 0.55, 1.6)
	for id, c in cards do
		local n = state:GetAttribute(id .. "Queue") or 0
		c.stroke.Enabled = id == mine
		c.detail.Text = if n > 0 then n .. " ready" else (if c.mode.size == 1 then "Every player alone" else "Teams of " .. c.mode.size)
	end
	ready.Text = if on then "Cancel" else "Ready up"
	ready.BackgroundColor3, ready.TextColor3 = if on then BROWN else SAND, if on then BEIGE else BROWN
	local ends = state:GetAttribute(mine .. "Ends") or 0
	local phase = state:GetAttribute("phase")
	info.Text = if phase == "loading" then "Building the island"
		elseif phase == "play" or phase == "over" then "A match is running. You join the next one."
		elseif on and ends > 0 then `Match starts in {math.max(0, math.ceil(ends - workspace:GetServerTimeNow()))}. Bots fill the empty places.`
		elseif on then "Finding players"
		else "Friends who ready up together share a team."
end

function Menu.show(on: boolean)
	if gui.Enabled ~= on then
		gui.Enabled = on
		GuiService.SelectedObject = if on and UserInputService.GamepadEnabled then ready else nil
	end
end

return Menu
