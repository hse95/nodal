/**
 * The tools that Nodal Connect offers to Claude: the assistant's own (tools.ts), with a title and hints for each, the
 * modeling guide, and one that adds many components at once, so that a model does not take fifty calls.
 * relay/src/tools.json is written from here (npm run connect:tools); a test compares the two.
 */
import { TOOL_DEFS } from './tools';

type Hints = [title: string, readOnly: boolean, destructive: boolean];
const HINTS: Record<string, Hints> = {
  list_component_types: ['List component types', true, false], describe_components: ['Describe components', true, false], get_graph: ['Read the canvas', true, false],
  set_parameter: ['Set a value', false, false], connect: ['Connect components', false, false], disconnect: ['Remove a wire', false, true], delete_component: ['Delete a component', false, true],
  arrange: ['Tidy the layout', false, false], run_analysis: ['Solve the model', true, false], get_results: ['Read results', true, false],
  compare_designs: ['Compare designs', false, false],
  load_template: ['Add a template', false, false], load_example: ['Open an example', false, true],
};
/** Claude's directory wants descriptions that say what a tool does, without advice on when to call which tool. The assistant's own keep that advice. */
const PLAIN: [advice: string, plain: string][] = [
  [' Use describe_components for ports and settings.', ' Ports and settings are not in the list.'],
  [' Give every component a `label` of its own: later calls, also in the same step, can refer to it by that label.', ' A component can be named by its `label` as well as by its id, also by later items of the same call.'],
  [' Ask for the component that answers the question.', ''],
  [' Call again with only `id` when it says it is still running.', ' With only `id`: the state of a comparison that is still running.'],
];
const plain = (d: string) => PLAIN.reduce((x, [from, to]) => x.replace(from, to), d);
export const GUIDE_TOOL = 'modeling_guide', ADD_MANY = 'add_components', MAX_ADD = 80;
export const INSTRUCTIONS = 'Nodal is a structural analysis app that is open in the user\'s browser. These tools build, change and solve the model on its canvas, live. modeling_guide describes the components, units and supports; it is useful before building a model. All values come from Nodal\'s solver, through get_results.';

export function connectTools() {
  const one = TOOL_DEFS.find(t => t.name === 'add_component')!, annotated = (name: string, description: string, inputSchema: unknown, [title, readOnlyHint, destructiveHint]: Hints) => ({ name, title, description, inputSchema, annotations: { title, readOnlyHint, destructiveHint, openWorldHint: false } });
  return {
    instructions: INSTRUCTIONS,
    tools: [
      annotated(GUIDE_TOOL, 'Reference for modeling in Nodal, in the units of the open project: conventions for geometry, supports and loads, which analysis answers which question, recipes for common structures, and every component with its ports. About 50,000 characters; `part` returns less: "basics" (conventions, analyses, recipes; 18,000) or "components" (the list of components; 30,000).', { type: 'object', properties: { part: { type: 'string', enum: ['basics', 'components'] } }, additionalProperties: false }, ['Modeling guide', true, false]),
      ...TOOL_DEFS.flatMap(t => t.name === 'add_component'
        ? [annotated(ADD_MANY, `Add one or more components (up to ${MAX_ADD}) in the order given. Each item works like this. ${plain(t.description)}`, { type: 'object', properties: { components: { type: 'array', minItems: 1, maxItems: MAX_ADD, items: one.input_schema } }, required: ['components'], additionalProperties: false }, ['Add components', false, false])]
        : [annotated(t.name, plain(t.description), t.input_schema, HINTS[t.name])]),
    ],
  };
}
