"use client";

import { Component, type ReactNode } from "react";

/** Keeps a preview that breaks from taking the builder under it along, and
 * what is not saved there: `fallback` stands in its place, and is handed the
 * way to build the preview anew. */
export class PreviewGuard extends Component<{ fallback: (again: () => void) => ReactNode; children: ReactNode }, { broken: boolean }> {
  state = { broken: false };

  again = () => this.setState({ broken: false });

  static getDerivedStateFromError() {
    return { broken: true };
  }

  render() {
    return this.state.broken ? this.props.fallback(this.again) : this.props.children;
  }
}
