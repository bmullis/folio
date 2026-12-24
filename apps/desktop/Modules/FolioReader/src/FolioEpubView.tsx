import { useCallback, useLayoutEffect, useRef } from "react";
import {
  registerView,
  viewPropsSetters,
  type SharedViewProps,
} from "nitro-ui-renderer";
import type { EpubReaderTheme, EpubScrollEvent } from "./FolioReaderTypes";
import { NativeFolioEpubView } from "./NativeFolioEpubView.nitro";

interface NativeFolioEpubViewHostProps
  extends Omit<SharedViewProps, "children"> {
  url: string;
  theme: EpubReaderTheme;
  fontSize: number;
  initialScrollRatio: number;
}

declare module "nitro-ui-renderer" {
  interface ViewDefinitionMap {
    FolioEpubView: {
      view: NativeFolioEpubView;
      props: NativeFolioEpubViewHostProps;
    };
  }
}

const FolioEpubViewHost = registerView(
  "FolioEpubView",
  () => new NativeFolioEpubView(),
  {
    ...viewPropsSetters,
    url: (view, value) => {
      view.url = value;
    },
    theme: (view, value) => {
      view.theme = value;
    },
    fontSize: (view, value) => {
      view.fontSize = value;
    },
    initialScrollRatio: (view, value) => {
      view.initialScrollRatio = value;
    },
  },
);

export interface FolioEpubViewProps extends Omit<SharedViewProps, "children"> {
  readonly url: string;
  readonly theme?: EpubReaderTheme;
  readonly fontSize?: number;
  readonly initialScrollRatio?: number;
  readonly onScrollProgress?: (event: EpubScrollEvent) => void;
}

export function FolioEpubView(props: FolioEpubViewProps) {
  const {
    url,
    theme = "system",
    fontSize = 18,
    initialScrollRatio = 0,
    onScrollProgress,
    ...viewProps
  } = props;

  const latestProps = useRef(props);
  useLayoutEffect(() => {
    latestProps.current = props;
  });

  const attachRef = useCallback((nativeView: NativeFolioEpubView | null) => {
    if (nativeView === null) {
      return;
    }
    nativeView.setOnScrollProgress((event) => {
      latestProps.current.onScrollProgress?.(event);
    });
    return () => {
      nativeView.setOnScrollProgress(undefined);
    };
  }, []);

  return (
    <FolioEpubViewHost
      {...viewProps}
      ref={attachRef}
      url={url}
      theme={theme}
      fontSize={fontSize}
      initialScrollRatio={initialScrollRatio}
    />
  );
}
