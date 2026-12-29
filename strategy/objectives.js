'use strict';

const resourceGoals = ['hp', 'atk', 'def', 'yellow_keys', 'money'];
const routeGoals = ['monsters', 'slimes', 'min_moves'];
const goals = [...resourceGoals, ...routeGoals];
const slimeIds = new Set(['greenSlime', 'redSlime', 'blackSlime', 'slimelord']);

module.exports = {resourceGoals, routeGoals, goals, slimeIds};
