import { createContext, useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, type ComponentRef, type RefObject } from "react";
import { Keyboard, KeyboardAvoidingView, ScrollView, View, type ScrollViewProps, type ViewProps } from "react-native";

import { useNavigationBarInset } from "./navigation-bar-inset";
import { PlaceTopContext } from "./screen";

type ViewElement = ComponentRef<typeof View>;

type FormScroll = {
  // A field tells when the cursor enters it, with the block it belongs to, and when the cursor leaves.
  fieldFocused: (field: ViewElement | null, block: ViewElement | null) => void;
  fieldBlurred: (field: ViewElement | null) => void;
  // Something appeared after a press and must be seen whole.
  show: (element: ViewElement | null) => void;
  // The same for a field that has just been told what is wrong with it.
  messageAppeared: (field: ViewElement | null) => void;
  // A part of the form opens or closes in steps, or is done with it.
  partMoves: (moves: boolean) => void;
};

const FormScrollContext = createContext<FormScroll | null>(null);
// The AboveKeyboard block around a field, if any.
const FormBlockContext = createContext<RefObject<ViewElement | null> | null>(null);
// Whether the form around is on the screen already, with all it opened with.
const FormIsOpenContext = createContext<RefObject<boolean> | null>(null);
// Whether the part around opens at this moment (see unfolding.tsx). What is in it has its own
// height from the start, and can only be scrolled to once the part has it too.
export const IsUnfoldingContext = createContext(false);

// For a field: how to tell the scrolling form it sits in, if any, where the cursor is.
export function useFormScroll() {
  const form = useContext(FormScrollContext);
  const block = useContext(FormBlockContext);

  return {
    fieldFocused: (field: ViewElement | null) => form?.fieldFocused(field, block?.current ?? null),
    fieldBlurred: (field: ViewElement | null) => form?.fieldBlurred(field),
  };
}

// For a field that can have a message under it: when one appears, the form shows
// it with its field, wherever it was. Save is at the end of a form, and what is
// wrong can be above the screen by then.
export function useMessageInView(field: RefObject<ViewElement | null>, hasMessage: boolean) {
  const form = useContext(FormScrollContext);
  // A form can also open with a message: it is then read from its top, like any other.
  const hadMessage = useRef(hasMessage);
  const tellForm = useEffectEvent(() => form?.messageAppeared(field.current));
  useEffect(() => {
    if (hasMessage && !hadMessage.current) {
      tellForm();
    }
    hadMessage.current = hasMessage;
  }, [hasMessage]);
}

// For a part that opens or closes in steps: the form does not run after its fields at each
// of them, and shows at the end what has something wrong in it.
export function usePartMoves(isMoving: boolean) {
  const form = useContext(FormScrollContext);
  const tellForm = useEffectEvent((moves: boolean) => form?.partMoves(moves));
  useEffect(() => {
    if (isMoving) {
      tellForm(true);
      return () => tellForm(false);
    }
  }, [isMoving]);
}

// Space kept between the keyboard, or the end of the screen, and what sits just above it.
const gapAboveKeyboard = 12;
// Space kept above a field that had to be scrolled back into view.
const gapAboveField = 8;
// How long a message is the news of the form, in milliseconds: what it moves around it is laid out by then.
const newsLasts = 600;
// How long the last step of a part that opened can still be on its way, in milliseconds.
const lastStep = 150;

export type FormScrollViewProps = ScrollViewProps & {
  // A tab bar sits under this form. It already keeps the content clear of the
  // phone's navigation bar, so the content does not end with that space.
  aboveTabBar?: boolean;
};

// The scrolling body of any screen that has text fields. When the keyboard
// opens, the body shrinks to the room left above it, so every field and button
// can still be scrolled into view. The app draws under the system bars, and
// Android then lays the keyboard over the screen without resizing anything:
// a plain ScrollView leaves its lower half out of reach there.
//
// It also moves by itself, as little as possible: the field being typed in is
// shown whole, and with it the rest of its block down to the button when that
// fits above the keyboard.
//
// It stands straight in a Screen or in a ScreenPage, with nothing else around it.
export function FormScrollView({ aboveTabBar = false, children, onLayout, onScroll, onContentSizeChange, ...scrollViewProps }: FormScrollViewProps) {
  const navigationBar = useNavigationBarInset();
  const placeTop = useContext(PlaceTopContext);
  const scrollView = useRef<ComponentRef<typeof ScrollView>>(null);
  const content = useRef<ViewElement>(null);
  // Height of the scrolling area. It shrinks while the keyboard is open.
  const room = useRef(0);
  const scrolledBy = useRef(0);
  // The field that has the cursor, and the block whose end should show with it.
  const focused = useRef<{ field: ViewElement; block: ViewElement | null } | null>(null);
  // This effect runs after those of what the form opens with.
  const isOpen = useRef(false);
  useLayoutEffect(() => {
    isOpen.current = true;
  }, []);

  // What scrolls: positions are measured inside it. A browser's ScrollView does
  // not hand it over through `innerViewRef`, and is asked for it instead.
  const insideOf = (): ViewElement | null => content.current ?? scrollView.current?.getInnerViewRef?.() ?? null;

  const scrollTo = (y: number) => {
    // One frame later: the phone applies a new height after the layout event,
    // and a scroll asked before that is cut to the old height.
    requestAnimationFrame(() => {
      scrollView.current?.scrollTo({ y: Math.max(y, 0), animated: true });
    });
  };

  const keepFieldInView = () => {
    const inside = insideOf();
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

  const show = (element: ViewElement | null) => {
    const inside = insideOf();
    if (!element || !inside) {
      return;
    }
    element.measureLayout(inside, (_left, top, _width, height) => {
      const wanted = top + height + gapAboveKeyboard - room.current;
      if (wanted > scrolledBy.current + 1) {
        // Its end is below the screen: forward, just enough, and never past its start.
        scrollTo(Math.min(wanted, top - gapAboveField));
      } else if (scrolledBy.current > top + 1) {
        // Its start is above the screen: back to it.
        scrollTo(top - gapAboveField);
      } else if (element === told.current?.field) {
        // It is in view, and stays there: the form may be on its way to somewhere else.
        scrollTo(scrolledBy.current);
      }
    });
  };
  // The first field that was told what is wrong with it, and when. The block
  // around it gets taller with its message, a moment before or after, and would
  // show its own start: for that moment the field goes before it.
  const told = useRef<{ field: ViewElement; at: number } | null>(null);
  const isNews = () => told.current !== null && performance.now() - told.current.at < newsLasts;
  // How many parts open or close at this moment, and until when the last one counts as moving.
  const moving = useRef({ parts: 0, until: 0 });
  const isStill = () => moving.current.parts === 0 && performance.now() >= moving.current.until;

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
    show: (element) => show(isNews() ? (told.current?.field ?? null) : element),
    messageAppeared: (field) => {
      // Of several at once, the fields tell in the order of the form: the first is where to begin.
      if (!field || isNews()) {
        return;
      }
      told.current = { field, at: performance.now() };
      requestAnimationFrame(() => show(field));
    },
    partMoves: (moves) => {
      moving.current.parts += moves ? 1 : -1;
      if (!moves) {
        moving.current.until = performance.now() + lastStep;
        if (isNews()) {
          // It was told in a part that had no height yet.
          show(told.current?.field ?? null);
        }
      }
    },
  };

  return (
    <KeyboardAvoidingView className="flex-1" behavior="padding" keyboardVerticalOffset={placeTop}>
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
          if (isStill()) {
            keepFieldInView();
          }
          onContentSizeChange?.(width, height);
        }}
        onScroll={(event) => {
          scrolledBy.current = event.nativeEvent.contentOffset.y;
          onScroll?.(event);
        }}>
        <FormIsOpenContext.Provider value={isOpen}>
          <FormScrollContext.Provider value={form}>{children}</FormScrollContext.Provider>
        </FormIsOpenContext.Provider>
        {/* The end of the content stays clear of the phone's navigation bar, which is drawn over the app. */}
        {!aboveTabBar && navigationBar > 0 ? <View style={{ height: navigationBar }} /> : null}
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

export type BroughtIntoViewProps = ViewProps & {
  // For a block that also gets taller with what is chosen in the form: the form
  // then moves only while this is true, such as while something is wrong in it.
  when?: boolean;
};

// Wraps something that appears after a press and must be read or answered at
// once: a question before something is removed, the result of a form. When it
// appears, and when it gets taller (a message opens inside it), FormScrollView
// scrolls just enough to show it whole. Without it, what opens at the bottom of
// a small screen stays cut. It does nothing when it is only pushed up or down
// by what changes around it: the screen must not leave a field someone types in.
// Nor for being there when the form opens: a form is read from its top.
export function BroughtIntoView({ onLayout, when = true, ...viewProps }: BroughtIntoViewProps) {
  const form = useContext(FormScrollContext);
  const isFormOpen = useContext(FormIsOpenContext);
  const isUnfolding = useContext(IsUnfoldingContext);
  const element = useRef<ViewElement>(null);
  const heightShown = useRef(0);
  // True until it is laid out with the form it opened with, null until that is known.
  const openedWithForm = useRef<boolean | null>(null);
  useLayoutEffect(() => {
    openedWithForm.current ??= isFormOpen?.current === false;
  }, [isFormOpen]);
  // It appeared in a part that was opening: it is shown once that part is open.
  const waits = useRef(false);
  const show = useEffectEvent(() => form?.show(element.current));
  useEffect(() => {
    if (!isUnfolding && waits.current) {
      waits.current = false;
      show();
    }
  }, [isUnfolding]);

  return (
    <View
      {...viewProps}
      ref={element}
      onLayout={(event) => {
        const { height } = event.nativeEvent.layout;
        if (openedWithForm.current) {
          openedWithForm.current = false;
        } else if (when && height > heightShown.current + 1) {
          if (isUnfolding) {
            waits.current = true;
          } else {
            form?.show(element.current);
          }
        }
        heightShown.current = height;
        onLayout?.(event);
      }}
    />
  );
}
