import { Project } from './project'

export interface TestCase {
	testCaseID: string
	projectID: string
	creationDate: number
	testCaseNumber: number
	title: string
	description?: string
	testInstructions?: string
	propertyValues: Record<string, string>
	attachments?: TestCaseAttachment[]
	jiraLinks?: JiraLink[]
	createdBy?: string
	updatedBy?: string
	modifyDate?: number
	// deleted while used by test runs, which keep its results
	isArchived?: boolean
	// the suite or section it's filed in
	sectionID?: string
	// free labels such as smoke or payments
	labels?: string[]
	// free text instructions, or steps each with its expected result
	format?: TestCaseFormat
	steps?: TestCaseStep[]
}

export enum TestCaseFormat {
	text = 'TEXT',
	steps = 'STEPS',
}

// a step of a test case, or a shared step inserted as a block
export interface TestCaseStep {
	stepID: string
	action?: string
	expected?: string
	sharedStep?: SharedStep
}

// a step sent when saving a test case
export type StepInput = {
	action?: string
	expected?: string
	sharedStepID?: string
}

// steps reused by several test cases; editing them updates every test case that uses them
export interface SharedStep {
	sharedStepID: string
	name: string
	items: { action: string; expected?: string }[]
	usageCount: number
}

// a step as copied into a test run, with shared steps expanded
export interface TestCaseRunStep {
	stepID: string
	action: string
	expected?: string
	sharedStepName?: string
}

// how a step went in one result
export type StepResult = {
	stepID: string
	status?: TestCaseRunStatus
	actual?: string
}

// a result being prepared, kept on the server until it's saved
export type ResultDraft = {
	status?: TestCaseRunStatus
	notes?: string
	stepResults: StepResult[]
	updatedAt?: number
}

// a folder of test cases; the ones without a parent are the project's suites
export interface TestCaseSection {
	sectionID: string
	parentID?: string
	name: string
	// order among its siblings
	position: number
}

export interface JiraLink {
	linkID: string
	creationDate: number
	issueKey: string
	issueURL: string
}

export interface JiraIssue {
	issueKey: string
	issueURL: string
	summary?: string
	status?: string
	statusCategory?: 'new' | 'indeterminate' | 'done' | string
	error?: string
	assigneeAccountID?: string
	assigneeName?: string
}

export interface JiraTransition {
	transitionID: string
	name: string
	toStatus?: string
	toStatusCategory?: string
}

// a linked issue to close on a pass or reopen on a fail
export type JiraIssueTransition = {
	issueKey: string
	transitionID: string
	assigneeAccountID?: string
}

export interface JiraConfiguration {
	isEnabled: boolean
	baseURL?: string
	projectKey?: string
	issueType?: string
}

// a Jira project, called a space in newer Jira Cloud sites
export interface JiraSpace {
	key: string
	name: string
}

export interface JiraIssueType {
	id: string
	name: string
}

export interface JiraUser {
	accountID: string
	displayName: string
	emailAddress?: string
	avatarURL?: string
}

export type CreateJiraIssue = {
	summary: string
	stepsToReproduce: string
	expectedResult: string
	actualResult: string
	buildNumber: string
}

export enum UserRole {
	admin = 'ADMIN',
	tester = 'TESTER',
}

export interface UserSummary {
	userID: string
	displayName: string
}

// whether testers say which device (from SparkStock) they tested on
export enum DeviceMode {
	off = 'OFF',
	optional = 'OPTIONAL',
	required = 'REQUIRED',
}

// the device a result was recorded on: its SparkStock asset tag and a copy of its details
export interface ResultDevice {
	ref: string
	name?: string
	model?: string
	version?: string
}

// a device as SparkStock lists it
export interface StockDevice {
	ref: string
	name?: string
	manufacturer?: string
	model?: string
	type?: string
	version?: string
	status?: string
	holderUserID?: string
	holderName?: string
}

export interface StockConfiguration {
	isEnabled: boolean
}

export enum JiraFailureMode {
	disabled = 'DISABLED',
	manual = 'MANUAL',
	automatic = 'AUTOMATIC',
}

export enum NotificationType {
	testRunAssigned = 'TEST_RUN_ASSIGNED',
	testRunCompleted = 'TEST_RUN_COMPLETED',
	jiraIssueFailed = 'JIRA_ISSUE_FAILED',
	jiraReporterNotSet = 'JIRA_REPORTER_NOT_SET',
	// sent by another app of the suite, e.g. SparkStock; its link opens that app
	external = 'EXTERNAL',
}

export interface AppNotification {
	notificationID: string
	creationDate: number
	type: NotificationType
	title: string
	message: string
	link?: string
	isRead: boolean
	// the app that sent an external notification
	appName?: string
}

export interface NotificationList {
	unreadCount: number
	notifications: AppNotification[]
}

export interface SimilarJiraIssue {
	issueKey: string
	issueURL: string
	summary: string
	status?: string
	statusCategory?: string
	similarity: number
}

export enum UserTheme {
	light = 'LIGHT',
	dark = 'DARK',
	system = 'SYSTEM',
}

export interface User {
	userID: string
	creationDate: number
	username: string
	displayName: string
	role: UserRole
	isActive: boolean
	theme: UserTheme
	defaultProjectShortCode?: string
	// the projects the user placed in their list, in order (short codes)
	projectOrder?: string[]
	projectIDs?: string[]
	notifyTestRunAssigned: boolean
	notifyTestRunCompleted: boolean
	// reminders from other apps of the suite, e.g. SparkStock
	notifyExternal?: boolean
	isSuperAdmin: boolean
	// the Jira user this user's issues are reported as
	jiraAccountID?: string
	jiraDisplayName?: string
}

export interface TestRunSummary {
	testRunID: string
	testRunNumber: number
	title: string
	status: TestRunStatus
	creationDate: number
	createdBy?: string
	totalCount: number
	resultCounts: Record<TestCaseRunStatus, number>
}

export interface ProjectDashboard {
	project: Project
	testCaseCount: number
	propertyBreakdowns: {
		title: string
		counts: { value: string; count: number }[]
	}[]
	testRunCounts: Record<TestRunStatus, number>
	activeTestRuns: TestRunSummary[]
	recentTestRuns: TestRunSummary[]
	linkedJiraIssueCount: number
	currentBuild?: ProjectBuild
	currentBuildTimeline: BuildTimelinePoint[]
	currentBuildTimeSeconds?: number
}

// latest executed result of each test case on a build; rates are over pass, fail, skip and blocked
export interface BuildResultCounts {
	testCaseCount: number
	passed: number
	failed: number
	skipped: number
	blocked: number
	pending: number
	executed: number
	passRate?: number | null
	failRate?: number | null
}

export interface BuildTimelinePoint {
	testRunID: string
	testRunNumber: number
	title: string
	creationDate: number
	counts: BuildResultCounts
}

export interface BuildResults {
	// missing for the test runs without a build
	build?: ProjectBuild
	counts: BuildResultCounts
	testRuns: TestRunSummary[]
	timeline: BuildTimelinePoint[]
	timeSeconds?: number
}

export interface ProjectBuild {
	buildID: string
	buildNumber: string
	creationDate: number
	createdBy?: string
}

/** A token another app (like co-bord) uses to read the project through the integration API. */
export interface ProjectApiToken {
	tokenID: string
	name: string
	tokenPrefix: string
	creationDate: number
	createdBy?: string
	lastUsedAt?: number
	// read and write tokens also create sections, test cases and test plans
	canWrite: boolean
}

export interface TestCaseAttachment {
	attachmentID: string
	creationDate: number
	fileName: string
	contentType: string
	fileSize: number
	uploadedBy?: string
}

export type CreateTestCase = {
	title: string
	description: string
	testInstructions: string
	propertyValues: Record<string, string>
	sectionID?: string
	// a section by its path, e.g. "Mobile / Login", created if missing (imports)
	sectionPath?: string
	labels?: string[]
	format?: TestCaseFormat
	steps?: StepInput[]
}

export interface PropertyValue {
	propertyConfiguration: PropertyConfiguration
	value?: string
}

export enum PropertyType {
	text = 'TEXT',
	number = 'NUMBER',
	singleSelectList = 'SINGLE_SELECT_LIST',
}

export enum PropertyConfigurationSource {
	system = 'SYSTEM',
	customer = 'CUSTOMER',
}

export interface PropertyConfiguration {
	propertyConfigurationID: string
	creationDate: number
	source: PropertyConfigurationSource
	title: string
	propertyType: PropertyType
	isRequired: boolean
	defaultValue?: string
	selectOptions?: string[]
}

export interface EnumConfiguration {
	options: string[]
	defaultValue?: string
}

export interface PropertyConfigurationResponse {
	data: PropertyConfiguration[]
}

// how many test cases a bulk edit changed; deleting archives the ones used in test runs
export interface BulkEditResult {
	updated: number
	archived: number
	deleted: number
}

export interface FetchResponse<T> {
	data: T
}

export enum TestRunStatus {
	pending = 'PENDING',
	inProgress = 'IN_PROGRESS',
	abort = 'ABORT',
	complete = 'COMPLETE',
}

export interface TestRun {
	testRunID: string
	creationDate: number
	testRunNumber: number
	status: TestRunStatus
	title: string
	description?: string
	createdBy?: string
	assignees: UserSummary[]
	build?: ProjectBuild
	trackTime: boolean
	// total set by an admin, replacing the tracked time
	timeOverrideSeconds?: number
	// the test plan it was launched from
	testPlanID?: string
	testPlanName?: string
	// created through the integration API instead of in the app
	automated: boolean
}

// a template of test cases: those in its sections (and nested ones), with any of its labels, or chosen
export interface TestPlan {
	testPlanID: string
	name: string
	description?: string
	sectionIDs: string[]
	labels: string[]
	testCaseIDs: string[]
	createdBy?: string
	updatedBy?: string
	modifyDate?: number
}

// a type alias, unlike an interface, can be submitted as JSON as is
export type SaveTestPlan = {
	name: string
	description?: string
	sectionIDs: string[]
	labels: string[]
	testCaseIDs: string[]
}

export interface ProjectTestPlansOutletContext {
	project: Project
	testPlans: TestPlan[]
	testCases: TestCase[]
	sections: TestCaseSection[]
	testRuns: TestRun[]
}

export interface RunningTimer {
	userID?: string
	displayName?: string
	startedAt: number
}

export interface TimeEntry {
	timeEntryID: string
	testCaseRunID: string
	testCaseNumber: number
	testCaseTitle: string
	user?: string
	startedAt: number
	endedAt?: number
	seconds: number
	isManual: boolean
}

export interface TestRunTime {
	trackTime: boolean
	trackedSeconds: number
	overrideSeconds?: number
	totalSeconds: number
	entries: TimeEntry[]
}

export enum TestCaseRunStatus {
	pending = 'PENDING',
	pass = 'PASS',
	fail = 'FAIL',
	skip = 'SKIP',
	blocked = 'BLOCKED',
}

export interface TestCaseRun {
	testCaseRunID: string
	creationDate: number
	testCase: TestCase
	status: TestCaseRunStatus
	title: string
	description?: string
	testInstructions?: string
	notes?: string
	executedBy?: string
	assignedTo?: UserSummary
	// time spent so far, counting running timers up to when it was loaded
	timeSeconds: number
	runningTimers: RunningTimer[]
	// when the current result was recorded
	executedAt?: number
	// every result recorded, oldest first; the latest one is the status
	results: TestCaseResult[]
	// copied from the test case when the run was created
	format?: TestCaseFormat
	steps?: TestCaseRunStep[]
	// the device of the latest result
	device?: ResultDevice
}

export interface TestCaseResult {
	resultID: string
	status: TestCaseRunStatus
	notes?: string
	recordedBy?: string
	recordedByID?: string
	recordedAt: number
	// the evidence of this result
	attachments: TestCaseAttachment[]
	// how each step went, for test cases written as steps
	stepResults?: StepResult[]
	// what an app reported with the result through the integration API (JSON), e.g. a replay's comparison
	report?: string
	// the SparkStock device it was recorded on
	device?: ResultDevice
}

// a result of a test case in any test run of its project
export interface TestCaseHistoryEntry {
	result: TestCaseResult
	testRunID: string
	testRunNumber: number
	testRunTitle: string
	buildNumber?: string
	// whether it's the result the test case ended with in that run
	isLatestInRun: boolean
	testRunCreationDate: number
}

export type UpdateTestCaseRunDetails = {
	title: string
	description?: string
	testInstructions?: string
	applyToTestCase: boolean
}

export type UpdateTestRun = {
	title: string
	description?: string
	status: TestRunStatus
	trackTime?: boolean
}

export interface ProjectTestCasesOutletContext {
	project: Project
	testCases: TestCase[]
	properties: PropertyConfiguration[]
	sections: TestCaseSection[]
	sharedSteps: SharedStep[]
}

export interface TestCaseOutletContext {
	project: Project
	testCase: TestCase
	properties: PropertyConfiguration[]
	propertyValues: PropertyValue[]
	sections: TestCaseSection[]
	// every label used in the project
	labels: string[]
	sharedSteps: SharedStep[]
}

export interface ProjectTestRunsOutletContext {
	project: Project
}

export interface ProjectTestCaseRunsOutletContext {
	project: Project
	testRun: TestRun
	testCaseRuns: TestCaseRun[]
	properties: PropertyConfiguration[]
	projectUsers: UserSummary[]
	builds: ProjectBuild[]
	time: TestRunTime
	sections: TestCaseSection[]
}

export type ErrorResponse = {
	message: string
}

export interface PropertyConfigurationOutletContext {
	properties: PropertyConfiguration[]
}

export interface PropertyConfigurationDetailsOutletContext {
	property: PropertyConfiguration
}

/** Signed in to another SparkyTC server: the projects it shows them, to copy one into this project. */
export interface ImportConnection {
	connection: string
	server: string
	projects: { projectID: string; title: string; projectShortCode: string }[]
}

/** A copy from another SparkyTC server into a project: what it has done so far. */
export interface ImportJob {
	state: 'running' | 'done' | 'failed'
	source: string
	step?: string | null
	counts: Record<string, number>
	problems: string[]
	startedAt: number
	finishedAt?: number | null
}
