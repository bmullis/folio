import { useCallback, useLayoutEffect, useRef } from "react";
import {
  registerView,
  viewPropsSetters,
  type SharedViewProps,
} from "nitro-ui-renderer";
import type { PdfProgressEvent } from "./FolioReaderTypes";
import { NativeFolioPdfView } from "./NativeFolioPdfView.nitro";

interface NativeFolioPdfViewHostProps
  extends Omit<SharedViewProps, "children"> {
  url: string;
  page: number;
  scaleFactor: number;
}

declare module "nitro-ui-renderer" {
  interface ViewDefinitionMap {
    FolioPdfView: {
      view: NativeFolioPdfView;
      props: NativeFolioPdfViewHostProps;
    };
  }
}

const FolioPdfViewHost = registerView(
  "FolioPdfView",
  () => new NativeFolioPdfView(),
  {
    ...viewPropsSetters,
    url: (view, value) => {
      view.url = value;
    },
    page: (view, value) => {
      view.page = value;
    },
    scaleFactor: (view, value) => {
      view.scaleFactor = value;
    },
  },
);

export interface FolioPdfViewProps extends Omit<SharedViewProps, "children"> {
  readonly url: string;
  readonly page?: number;
  readonly scaleFactor?: number;
  readonly onProgressChange?: (event: PdfProgressEvent) => void;
}

export function FolioPdfView(props: FolioPdfViewProps) {
  const { url, page = 1, scaleFactor = 1.0, onProgressChange, ...viewProps } =
    props;

  const latestProps = useRef(props);
  useLayoutEffect(() => {
    latestProps.current = props;
  });

  const attachRef = useCallback((nativeView: NativeFolioPdfView | null) => {
    if (nativeView === null) {
      return;
    }
    nativeView.setOnProgressChange((event) => {
      latestProps.current.onProgressChange?.(event);
    });
    return () => {
      nativeView.setOnProgressChange(undefined);
    };
  }, []);

  return (
    <FolioPdfViewHost
      {...viewProps}
      ref={attachRef}
      url={url}
      page={page}
      scaleFactor={scaleFactor}
    />
  );
}
