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
  // The block that ends the form, set by AboveKeyboard.
  formEnd: RefObject<ViewElement | null>;
  // A field tells when the cursor enters and leaves it.
  fieldFocused: (field: ViewElement | null) => void;
  fieldBlurred: (field: ViewElement | null) => void;
};

const FormScrollContext = createContext<FormScroll | null>(null);

// For a field: the scrolling form it sits in, if any.
export const useFormScroll = () => useContext(FormScrollContext);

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
// shown whole, and with it the rest of the form down to the button when that
// fits above the keyboard.
export function FormScrollView({ children, onLayout, onScroll, onContentSizeChange, ...scrollViewProps }: ScrollViewProps) {
  const insets = useSafeAreaInsets();
  const scrollView = useRef<ComponentRef<typeof ScrollView>>(null);
  const content = useRef<ViewElement>(null);
  // Height of the scrolling area. It shrinks while the keyboard is open.
  const room = useRef(0);
  const scrolledBy = useRef(0);
  const focusedField = useRef<ViewElement | null>(null);
  const formEnd = useRef<ViewElement | null>(null);

  const scrollTo = (y: number) => {
    // One frame later: the phone applies a new height after the layout event,
    // and a scroll asked before that is cut to the old height.
    requestAnimationFrame(() => {
      scrollView.current?.scrollTo({ y: Math.max(y, 0), animated: true });
    });
  };

  const keepFieldInView = () => {
    const field = focusedField.current;
    const inside = content.current;
    if (!field || !inside || !Keyboard.isVisible()) {
      return;
    }
    field.measureLayout(inside, (_left, fieldTop, _width, fieldHeight) => {
      const fieldBottom = fieldTop + fieldHeight;

      const place = (formBottom: number) => {
        // From the field down to the end of the form when that fits, the field alone when it does not.
        const fits = formBottom - fieldTop <= room.current;
        const end = fits ? Math.max(formBottom, fieldBottom) : fieldBottom;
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

      if (formEnd.current) {
        formEnd.current.measureLayout(inside, (_endLeft, endTop, _endWidth, endHeight) => place(endTop + endHeight));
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
    formEnd,
    fieldFocused: (field) => {
      focusedField.current = field;
      // The keyboard may already be open, when the cursor moves from one field to the next.
      keepFieldInView();
    },
    fieldBlurred: (field) => {
      if (focusedField.current === field) {
        focusedField.current = null;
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

// Wraps the end of a form: its last fields and its button. When the keyboard
// opens on a field, FormScrollView brings everything from that field down to
// the end of this block above the keyboard, if there is room. One per screen.
export function AboveKeyboard(viewProps: ViewProps) {
  const form = useFormScroll();

  return <View {...viewProps} ref={form?.formEnd} />;
}
