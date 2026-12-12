import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  type ComponentRef,
  type RefObject,
} from "react";
import { Keyboard, KeyboardAvoidingView, ScrollView, View, type ScrollViewProps, type ViewProps } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

type ViewElement = ComponentRef<typeof View>;

type FormScroll = {
  // A field tells when the cursor enters it, with the block it belongs to, and when the cursor leaves.
  fieldFocused: (field: ViewElement | null, block: ViewElement | null) => void;
  fieldBlurred: (field: ViewElement | null) => void;
};

const FormScrollContext = createContext<FormScroll | null>(null);
// The AboveKeyboard block around a field, if any.
const FormBlockContext = createContext<RefObject<ViewElement | null> | null>(null);

// For a field: how to tell the scrolling form it sits in, if any, where the cursor is.
export function useFormScroll() {
  const form = useContext(FormScrollContext);
  const block = useContext(FormBlockContext);

  return {
    fieldFocused: (field: ViewElement | null) => form?.fieldFocused(field, block?.current ?? null),
    fieldBlurred: (field: ViewElement | null) => form?.fieldBlurred(field),
  };
}

// Space kept between the keyboard and what sits just above it.
const gapAboveKeyboard = 12;
// Space kept above a field that had to be scrolled back into view.
const gapAboveField = 8;

// The scrolling body of any screen that has text fields. When the keyboard
// opens, the body shrinks to the room left above it, so every field and button
// can still be scrolled into view. The app draws under the system bars, and
// Android then lays the keyboard over the screen without resizing anything:
// a plain ScrollView leaves its lower half out of reach there.
//
// It also moves by itself, as little as possible: the field being typed in is
// shown whole, and with it the rest of its block down to the button when that
// fits above the keyboard.
export function FormScrollView({ children, onLayout, onScroll, onContentSizeChange, ...scrollViewProps }: ScrollViewProps) {
  const insets = useSafeAreaInsets();
  const scrollView = useRef<ComponentRef<typeof ScrollView>>(null);
  const content = useRef<ViewElement>(null);
  // Height of the scrolling area. It shrinks while the keyboard is open.
  const room = useRef(0);
  const scrolledBy = useRef(0);
  // The field that has the cursor, and the block whose end should show with it.
  const focused = useRef<{ field: ViewElement; block: ViewElement | null } | null>(null);

  const scrollTo = (y: number) => {
    // One frame later: the phone applies a new height after the layout event,
    // and a scroll asked before that is cut to the old height.
    requestAnimationFrame(() => {
      scrollView.current?.scrollTo({ y: Math.max(y, 0), animated: true });
    });
  };

  const keepFieldInView = () => {
    const inside = content.current;
    if (!focused.current || !inside || !Keyboard.isVisible()) {
      return;
    }
    const { field, block } = focused.current;
    field.measureLayout(inside, (_left, fieldTop, _width, fieldHeight) => {
      const fieldBottom = fieldTop + fieldHeight;

      const place = (blockBottom: number) => {
        // From the field down to the end of its block when that fits, the field alone when it does not.
        const fits = blockBottom - fieldTop <= room.current;
        const end = fits ? Math.max(blockBottom, fieldBottom) : fieldBottom;
        const gap = Math.min(gapAboveKeyboard, Math.max(room.current - (end - fieldTop), 0));
        const wanted = end + gap - room.current;
        if (wanted > scrolledBy.current + 1) {
          // Its end is behind the keyboard: forward, just enough.
          scrollTo(wanted);
        } else if (scrolledBy.current > fieldTop + 1) {
          // The start of the field is above the screen: back to it.
          scrollTo(Math.max(wanted, fieldTop - gapAboveField));
        }
        // Otherwise it is all in view. The person may have scrolled by hand: nothing moves.
      };

      if (block) {
        block.measureLayout(inside, (_blockLeft, blockTop, _blockWidth, blockHeight) => place(blockTop + blockHeight));
      } else {
        place(fieldBottom);
      }
    });
  };

  // On an iPhone the keyboard slides in after the layout has changed, and this
  // event is the only sign that it is now open. On Android the layout follows it.
  const keyboardOpened = useEffectEvent(keepFieldInView);
  useEffect(() => {
    const subscription = Keyboard.addListener("keyboardDidShow", () => keyboardOpened());
    return () => subscription.remove();
  }, []);

  const form: FormScroll = {
    fieldFocused: (field, block) => {
      focused.current = field ? { field, block } : null;
      // The keyboard may already be open, when the cursor moves from one field to the next.
      keepFieldInView();
    },
    fieldBlurred: (field) => {
      if (focused.current?.field === field) {
        focused.current = null;
      }
    },
  };

  return (
    <KeyboardAvoidingView className="flex-1" behavior="padding">
      <ScrollView
        ref={scrollView}
        innerViewRef={content}
        // A press on a button counts even while the keyboard is open.
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={32}
        {...scrollViewProps}
        onLayout={(event) => {
          room.current = event.nativeEvent.layout.height;
          keepFieldInView();
          onLayout?.(event);
        }}
        onContentSizeChange={(width, height) => {
          // A message appeared under a field, for example, and pushed the button down.
          keepFieldInView();
          onContentSizeChange?.(width, height);
        }}
        onScroll={(event) => {
          scrolledBy.current = event.nativeEvent.contentOffset.y;
          onScroll?.(event);
        }}>
        <FormScrollContext.Provider value={form}>{children}</FormScrollContext.Provider>
        {/* The end of the content stays clear of the phone's navigation bar, which is drawn over the app. */}
        {insets.bottom > 0 ? <View style={{ height: insets.bottom }} /> : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

// Wraps fields that belong together with their button: a whole form, or one
// card of a screen that has several. When the keyboard opens on one of its
// fields, FormScrollView brings everything from that field down to the end of
// this block above the keyboard, if there is room.
export function AboveKeyboard(viewProps: ViewProps) {
  const block = useRef<ViewElement>(null);

  return (
    <FormBlockContext.Provider value={block}>
      <View {...viewProps} ref={block} />
    </FormBlockContext.Provider>
  );
}
