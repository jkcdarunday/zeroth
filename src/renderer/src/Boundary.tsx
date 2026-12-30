import { Component, type ReactNode } from 'react'
import { Button } from './Button'

/** Keeps a fault in one part from emptying the whole window. */
export class Boundary extends Component<{ children: ReactNode; /** For the window itself, which can only be loaded again. */ whole?: boolean }, { error?: Error }> {
  override state: { error?: Error } = {}
  static getDerivedStateFromError(error: Error) { return { error } }
  override render() {
    const { error } = this.state
    if (!error) return this.props.children
    return <div className={this.props.whole ? 'boot' : 'warning'} role="alert"><p>This could not be shown: {error.message}</p><Button onClick={() => (this.props.whole ? location.reload() : this.setState({ error: undefined }))}>{this.props.whole ? 'Load the window again' : 'Try again'}</Button></div>
  }
}
