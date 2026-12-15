import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Animated, Image, Modal, PanResponder, Pressable, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import colors from "@/lib/theme/colors.json";
import { AppText, Icon, useNavigationBarInset } from "@/lib/ui";

const minScale = 1;
const maxScale = 4;
const doubleTapScale = 2.5;
const stepScale = 0.75;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

const distanceBetween = (first: { pageX: number; pageY: number }, second: { pageX: number; pageY: number }) =>
  Math.hypot(second.pageX - first.pageX, second.pageY - first.pageY);

function createZoomController(onDisplayScale: (scale: number) => void) {
  const scaleValue = new Animated.Value(1);
  const panX = new Animated.Value(0);
  const panY = new Animated.Value(0);

  const viewport = { width: 390, height: 844 };
  const gestureState = {
    scale: 1,
    x: 0,
    y: 0,
    startScale: 1,
    startDistance: 0,
    startX: 0,
    startY: 0,
    pinching: false,
    moved: false,
    lastTap: 0,
  };

  const apply = (nextScale: number, nextX: number, nextY: number, animate = false) => {
    const clampedScale = clamp(nextScale, minScale, maxScale);
    const maxX = Math.max(0, ((clampedScale - 1) * viewport.width) / 2);
    const maxY = Math.max(0, ((clampedScale - 1) * viewport.height) / 2.4);
    const clampedX = clampedScale <= 1 ? 0 : clamp(nextX, -maxX, maxX);
    const clampedY = clampedScale <= 1 ? 0 : clamp(nextY, -maxY, maxY);

    gestureState.scale = clampedScale;
    gestureState.x = clampedX;
    gestureState.y = clampedY;
    onDisplayScale(Math.round(clampedScale * 10) / 10);

    if (animate) {
      Animated.parallel([
        Animated.timing(scaleValue, { toValue: clampedScale, duration: 160, useNativeDriver: true }),
        Animated.timing(panX, { toValue: clampedX, duration: 160, useNativeDriver: true }),
        Animated.timing(panY, { toValue: clampedY, duration: 160, useNativeDriver: true }),
      ]).start();
    } else {
      scaleValue.setValue(clampedScale);
      panX.setValue(clampedX);
      panY.setValue(clampedY);
    }
  };

  const responder = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: (_, gesture) => gesture.numberActiveTouches >= 2 || Math.abs(gesture.dx) > 4 || Math.abs(gesture.dy) > 4,
    onPanResponderGrant: (event) => {
      const touches = event.nativeEvent.touches;
      gestureState.moved = false;
      gestureState.startScale = gestureState.scale;
      gestureState.startX = gestureState.x;
      gestureState.startY = gestureState.y;
      if (touches.length >= 2) {
        gestureState.pinching = true;
        gestureState.startDistance = distanceBetween(touches[0], touches[1]);
      } else {
        gestureState.pinching = false;
      }
    },
    onPanResponderMove: (event, gesture) => {
      const touches = event.nativeEvent.touches;
      if (touches.length >= 2) {
        const distance = distanceBetween(touches[0], touches[1]);
        if (!gestureState.pinching || gestureState.startDistance <= 0) {
          gestureState.pinching = true;
          gestureState.startDistance = distance;
          gestureState.startScale = gestureState.scale;
          return;
        }
        gestureState.moved = true;
        const nextScale = gestureState.startScale * (distance / gestureState.startDistance);
        apply(nextScale, gestureState.x, gestureState.y);
        return;
      }
      if (gestureState.pinching) {
        return;
      }
      if (gestureState.scale > 1 && (Math.abs(gesture.dx) > 2 || Math.abs(gesture.dy) > 2)) {
        gestureState.moved = true;
        apply(gestureState.scale, gestureState.startX + gesture.dx, gestureState.startY + gesture.dy);
      }
    },
    onPanResponderRelease: () => {
      if (!gestureState.moved && !gestureState.pinching) {
        const now = Date.now();
        if (now - gestureState.lastTap < 280) {
          gestureState.lastTap = 0;
          if (gestureState.scale > 1.1) {
            apply(1, 0, 0, true);
          } else {
            apply(doubleTapScale, 0, 0, true);
          }
        } else {
          gestureState.lastTap = now;
        }
      }
      gestureState.pinching = false;
    },
  });

  return {
    scaleValue,
    panX,
    panY,
    panHandlers: responder.panHandlers,
    setViewport: (width: number, height: number) => {
      viewport.width = width;
      viewport.height = height;
    },
    zoomBy: (delta: number) => apply(gestureState.scale + delta, gestureState.x, gestureState.y, true),
    reset: () => apply(1, 0, 0, true),
  };
}

export type PhotoZoomModalProps = {
  uri: string;
  onClose: () => void;
  onReplace?: () => void;
};

// Full-screen zoomable viewer for an animal's profile photo. Supports two-finger
// pinch, pan while zoomed, double-tap toggle, and explicit - / 1x / + buttons
// so it works smoothly across Android, iOS, and Web without extra native modules.
export function PhotoZoomModal({ uri, onClose, onReplace }: PhotoZoomModalProps) {
  const { t } = useTranslation("sheep", { keyPrefix: "photo" });
  const topInset = useSafeAreaInsets().top;
  const bottomInset = useNavigationBarInset();
  const { width, height } = useWindowDimensions();

  const [displayScale, setDisplayScale] = useState(1);
  const [controller] = useState(() => createZoomController(setDisplayScale));

  useEffect(() => {
    controller.setViewport(width, height);
  }, [controller, width, height]);

  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View className="flex-1 bg-ink" testID="photo-zoom-modal">
        <View className="flex-1 items-center justify-center overflow-hidden" {...controller.panHandlers}>
          <Animated.View
            style={{
              width,
              height: height * 0.78,
              transform: [{ translateX: controller.panX }, { translateY: controller.panY }, { scale: controller.scaleValue }],
            }}>
            <Image source={{ uri }} style={{ width: "100%", height: "100%" }} resizeMode="contain" />
          </Animated.View>
        </View>

        <View className="absolute left-0 right-0 flex-row items-center justify-end px-5" style={{ top: topInset + 12 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("close")}
            onPress={onClose}
            className="h-11 w-11 items-center justify-center rounded-full bg-card/20 active:opacity-70">
            <Icon name="x" size={22} color={colors.card} />
          </Pressable>
        </View>

        <View className="absolute left-0 right-0 flex-row items-center justify-center gap-2.5 px-5" style={{ bottom: bottomInset + 20 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("zoomOut")}
            aria-disabled={displayScale <= minScale}
            disabled={displayScale <= minScale}
            onPress={() => controller.zoomBy(-stepScale)}
            className={`h-11 min-w-11 items-center justify-center rounded-full bg-card/20 px-3.5 active:opacity-70 ${displayScale <= minScale ? "opacity-40" : ""}`}>
            <AppText variant="strong" color="onPrimary">
              −
            </AppText>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("resetZoom")}
            onPress={controller.reset}
            className="h-11 min-w-[64px] items-center justify-center rounded-full bg-card/20 px-4 active:opacity-70">
            <AppText variant="strong" color="onPrimary">
              {`${displayScale}×`}
            </AppText>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("zoomIn")}
            aria-disabled={displayScale >= maxScale}
            disabled={displayScale >= maxScale}
            onPress={() => controller.zoomBy(stepScale)}
            className={`h-11 min-w-11 items-center justify-center rounded-full bg-card/20 px-3.5 active:opacity-70 ${displayScale >= maxScale ? "opacity-40" : ""}`}>
            <AppText variant="strong" color="onPrimary">
              +
            </AppText>
          </Pressable>
          {onReplace ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("replace")}
              onPress={onReplace}
              className="ml-2 h-11 w-11 items-center justify-center rounded-full bg-card/20 active:opacity-70">
              <Icon name="camera" size={20} color={colors.card} />
            </Pressable>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}
