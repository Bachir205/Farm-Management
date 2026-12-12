import Svg, { Circle, Ellipse, Path, Rect } from "react-native-svg";

import colors from "@/lib/theme/colors.json";

import { iconShapes, type IconName, type IconShape } from "./icon-shapes";

export type IconProps = {
  name: IconName;
  size?: number;
  color?: string;
};

// Small icons get a slightly heavier line and large ones a lighter line, so
// the stroke looks the same weight at every size.
function strokeWidthFor(size: number) {
  if (size <= 16) return 2.4;
  if (size <= 20) return 2.2;
  if (size >= 40) return 1.6;
  return 2;
}

// Icons are decoration next to a label. A button that shows only an icon
// carries the accessibility label itself (see IconButton).
export function Icon({ name, size = 24, color = colors.ink }: IconProps) {
  const shapes: readonly IconShape[] = iconShapes[name];

  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={strokeWidthFor(size)}
      strokeLinecap="round"
      strokeLinejoin="round">
      {shapes.map((shape, index) => {
        switch (shape.kind) {
          case "path":
            return <Path key={index} d={shape.d} />;
          case "circle":
            return <Circle key={index} cx={shape.cx} cy={shape.cy} r={shape.r} />;
          case "rect":
            return (
              <Rect key={index} x={shape.x} y={shape.y} width={shape.width} height={shape.height} rx={shape.rx} />
            );
          case "ellipse":
            return (
              <Ellipse
                key={index}
                cx={shape.cx}
                cy={shape.cy}
                rx={shape.rx}
                ry={shape.ry}
                fill={shape.filled ? color : "none"}
              />
            );
        }
      })}
    </Svg>
  );
}
