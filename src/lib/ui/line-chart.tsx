import { useState } from "react";
import { View } from "react-native";
import Svg, { Circle, Line, Path } from "react-native-svg";

import colors from "@/lib/theme/colors.json";

import { AppText } from "./app-text";
import { chartOf, type ChartPoint } from "./chart-geometry";

export type { ChartPoint };

// The drawing, in the units of the screen: 110 for the values, room above for
// the dot of a point at the very top, and under the foot line for the half of
// a dot that sits on it.
const frame = { height: 128, top: 10, side: 8, bottom: 8 };

// The height kept for a number beside its line: the line is in its middle.
const numberHeight = 20;

// A line of one unit is sharp when it lies on one row of the screen, not across two.
const onOneRow = (y: number) => Math.floor(y) + 0.5;

export type LineChartProps = {
  // What was measured, a value a day. In any order: the chart puts the days in theirs.
  points: readonly ChartPoint[];
  // How a value of the scale is written beside its line, in the language of the app.
  formatValue: (value: number) => string;
  // What is written under the first day and under the last one.
  startLabel: string;
  endLabel: string;
  // The whole curve in one sentence, for a screen reader: the drawing is not read out.
  accessibilityLabel: string;
  testID?: string;
};

// A curve of values over days, made for a card: a line through the points on a
// real axis of time, a soft surface under it, a dot on the last point, a few
// lines with their numbers to read the values by, and a word under each end.
// Where everything goes is worked out in chart-geometry.ts. It draws nothing
// for points that make no curve: it takes two days.
export function LineChart({ points, formatValue, startLabel, endLabel, accessibilityLabel, testID }: LineChartProps) {
  // The drawing is as wide as the room it is given, which is known once it is laid out.
  const [width, setWidth] = useState(0);

  const chart = chartOf(points, { ...frame, width });
  if (!chart) {
    return null;
  }
  const numbers = chart.lines.map((line) => ({ ...line, text: formatValue(line.value) }));
  const longest = numbers.reduce((kept, number) => (number.text.length > kept.length ? number.text : kept), "");

  return (
    <View accessible accessibilityRole="image" accessibilityLabel={accessibilityLabel} testID={testID} className="flex-row">
      <View className="pr-2">
        {/* Not seen: it gives the column the width of its longest number. The numbers themselves are placed by their lines. */}
        <AppText variant="caption" className="opacity-0">
          {longest}
        </AppText>
        {numbers.map((number) => (
          <View
            key={number.value}
            style={{ top: number.y - numberHeight / 2, height: numberHeight }}
            className="absolute left-0 right-2 items-end justify-center">
            <AppText variant="caption" color="muted">
              {number.text}
            </AppText>
          </View>
        ))}
      </View>
      <View className="flex-1">
        <View style={{ height: frame.height }} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
          {chart.last ? (
            <Svg width={width} height={frame.height}>
              {chart.lines.map((line, place) => (
                // The foot line is the stronger one: the surface stands on it.
                <Line
                  key={line.value}
                  x1={0}
                  x2={width}
                  y1={onOneRow(line.y)}
                  y2={onOneRow(line.y)}
                  stroke={place === 0 ? colors["line-strong"] : colors.line}
                  strokeWidth={1}
                />
              ))}
              <Path d={chart.area} fill={colors["primary-soft"]} fillOpacity={0.7} />
              <Path d={chart.line} fill="none" stroke={colors.primary} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
              <Circle cx={chart.last.x} cy={chart.last.y} r={5.5} fill={colors.primary} stroke={colors.card} strokeWidth={2} />
            </Svg>
          ) : null}
        </View>
        <View className="flex-row justify-between gap-3">
          <AppText variant="caption" color="muted">
            {startLabel}
          </AppText>
          <AppText variant="caption" color="muted">
            {endLabel}
          </AppText>
        </View>
      </View>
    </View>
  );
}
