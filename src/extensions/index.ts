import type { ProviderExtension } from '../extension-api'
import agent from './agent'
import llamaServer from './llama-server'
import ollama from './ollama'
import openaiCompatible from './openai-compatible'

/** Extensions shipped with the app. Nothing else in Zeroth refers to them. */
export const builtinExtensions: ProviderExtension[] = [llamaServer, ollama, openaiCompatible, agent]
