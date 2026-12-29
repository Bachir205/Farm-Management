import { useEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, View, type GestureResponderEvent } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import Svg, { Circle, Line, Path } from "react-native-svg";

import colors from "@/lib/theme/colors.json";

import { AppText } from "./app-text";
import { chartOf, nearestPlace, placesOf, wordsPlace, type ChartPlace, type ChartPoint } from "./chart-geometry";
import { gliding, pressing } from "./motion";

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
  // A point in words, with its day and its value. With it, a finger on the curve is told which
  // point is the nearest: it can press, or go along.
  describePoint?: (point: ChartPoint) => string;
  testID?: string;
};

// A curve of values over days, made for a card: a line through the points on a
// real axis of time, a soft surface under it, a dot on the last point, a few
// lines with their numbers to read the values by, and a word under each end.
// Where everything goes is worked out in chart-geometry.ts. It draws nothing
// for points that make no curve: it takes two days.
export function LineChart({ points, formatValue, startLabel, endLabel, accessibilityLabel, describePoint, testID }: LineChartProps) {
  // The drawing is as wide as the room it is given, which is known once it is laid out.
  const [width, setWidth] = useState(0);
  // The point that a finger was on last. It stays marked once the finger is gone, which hides it.
  const [touched, setTouched] = useState<ChartPoint | null>(null);

  const chart = chartOf(points, { ...frame, width });
  if (!chart) {
    return null;
  }
  const places = describePoint ? placesOf(points, { ...frame, width }) : [];
  const marked = touched && places.filter((place) => place.day === touched.day && place.value === touched.value).at(-1);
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
        <TouchedCurve isTouchable={describePoint !== undefined} places={places} marked={marked ?? null} onTouched={setTouched} onWidth={setWidth}>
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
          {marked && describePoint ? <Mark place={marked} words={describePoint(marked)} width={width} /> : null}
        </TouchedCurve>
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

type TouchedCurveProps = {
  isTouchable: boolean;
  places: readonly ChartPlace[];
  marked: ChartPlace | null;
  onTouched: (place: ChartPlace | null) => void;
  onWidth: (width: number) => void;
  children: ReactNode;
};

// The drawing under a finger. A press marks the nearest point, and takes the mark off the point
// that has it. A finger that goes along the curve takes the mark with it; one that goes up or
// down scrolls the page, as anywhere else. For a screen reader it stays one picture.
function TouchedCurve({ isTouchable, places, marked, onTouched, onWidth, children }: TouchedCurveProps) {
  // Where the finger came down, on the page and along the drawing, and whether it went along since.
  const finger = useRef({ pageX: 0, pageY: 0, x: 0, wentAlong: false });
  const placeAt = (x: number) => {
    const nearest = nearestPlace(places, x);
    return nearest === null ? null : places[nearest];
  };
  const follow = ({ nativeEvent }: GestureResponderEvent) => {
    const place = placeAt(finger.current.x + nativeEvent.pageX - finger.current.pageX);
    if (place && place !== marked) {
      onTouched(place);
    }
  };

  if (!isTouchable) {
    return (
      <View style={{ height: frame.height }} onLayout={(event) => onWidth(event.nativeEvent.layout.width)}>
        {children}
      </View>
    );
  }
  return (
    <View
      style={{ height: frame.height }}
      onLayout={(event) => onWidth(event.nativeEvent.layout.width)}
      onStartShouldSetResponderCapture={({ nativeEvent }) => {
        finger.current = { pageX: nativeEvent.pageX, pageY: nativeEvent.pageY, x: nativeEvent.locationX, wentAlong: false };
        return false;
      }}
      onMoveShouldSetResponderCapture={({ nativeEvent }) => {
        const along = Math.abs(nativeEvent.pageX - finger.current.pageX);
        return along > 6 && along > Math.abs(nativeEvent.pageY - finger.current.pageY);
      }}
      onResponderGrant={(event) => {
        finger.current.wentAlong = true;
        follow(event);
        // The page does not scroll under a finger that goes along the curve.
        return true;
      }}
      onResponderMove={follow}
      onResponderTerminationRequest={() => false}>
      <Pressable
        accessible={false}
        focusable={false}
        onPress={() => {
          const place = placeAt(finger.current.x);
          if (!finger.current.wentAlong) {
            onTouched(place === marked ? null : place);
          }
        }}
        className="flex-1">
        <View style={{ flex: 1, pointerEvents: "none" }}>{children}</View>
      </Pressable>
    </View>
  );
}

// The size of the ring around a marked point, and what the words leave free around the point.
const ring = 16;
const aroundPoint = ring / 2 + 4;

// The point that is marked: a line from top to foot, a ring around it, and its words in the
// drawing, along its top, so that they never cover what the card says over the curve.
function Mark({ place, words, width }: { place: ChartPlace; words: string; width: number }) {
  const x = useSharedValue(place.x);
  const y = useSharedValue(place.y);
  const shown = useSharedValue(0);
  // As large as its words, which is known once they are laid out.
  const [size, setSize] = useState({ width: 0, height: 0 });
  const { left, top } = wordsPlace(place, size, { ...frame, width }, aroundPoint);
  const wordsX = useSharedValue(left);
  const wordsY = useSharedValue(top);
  const isPlaced = useRef(false);

  useEffect(() => {
    x.set(withSpring(place.x, pressing));
    y.set(withSpring(place.y, pressing));
  }, [x, y, place.x, place.y]);
  useEffect(() => {
    if (size.width > 0) {
      wordsX.set(isPlaced.current ? withSpring(left, gliding) : left);
      wordsY.set(isPlaced.current ? withSpring(top, gliding) : top);
      isPlaced.current = true;
      shown.set(withTiming(1, { duration: 120 }));
    }
  }, [wordsX, wordsY, shown, left, top, size.width]);

  const line = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
  const dot = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }, { translateY: y.get() }] }));
  const bubble = useAnimatedStyle(() => ({ opacity: shown.get(), transform: [{ translateX: wordsX.get() }, { translateY: wordsY.get() }] }));

  return (
    <>
      <Animated.View
        style={[{ position: "absolute", left: -0.75, top: 0, bottom: frame.bottom, width: 1.5, backgroundColor: colors["ink-2"], opacity: 0.5 }, line]}
      />
      <Animated.View
        style={[
          { position: "absolute", left: -ring / 2, top: -ring / 2, width: ring, height: ring, borderRadius: ring / 2 },
          { borderWidth: 3.5, borderColor: colors.primary, backgroundColor: colors.card },
          dot,
        ]}
      />
      <Animated.View
        testID="chart-mark"
        onLayout={({ nativeEvent: { layout } }) => setSize({ width: layout.width, height: layout.height })}
        style={[{ position: "absolute", left: 0, top: 0, maxWidth: width }, bubble]}>
        <View className="rounded-lg bg-ink px-2.5 py-1">
          <AppText variant="caption" color="onPrimary" className="text-center">
            {words}
          </AppText>
        </View>
      </Animated.View>
    </>
  );
}
