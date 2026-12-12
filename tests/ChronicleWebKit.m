#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>

// Exercise the production file:// bundle without accessing the user's WebKit data or Spotify.
int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc != 3) return 2;
        NSApplication *app = NSApplication.sharedApplication;
        [app setActivationPolicy:NSApplicationActivationPolicyAccessory];
        WKWebViewConfiguration *config = [[WKWebViewConfiguration alloc] init];
        config.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
        NSString *fixture = [NSString stringWithContentsOfFile:[NSString stringWithUTF8String:argv[2]]
            encoding:NSUTF8StringEncoding error:nil];
        if (!fixture) return 2;
        [config.userContentController addUserScript:[[WKUserScript alloc] initWithSource:fixture
            injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES]];
        NSWindow *window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 1040, 660)
            styleMask:NSWindowStyleMaskTitled backing:NSBackingStoreBuffered defer:NO];
        WKWebView *view = [[WKWebView alloc] initWithFrame:window.contentView.bounds configuration:config];
        window.contentView = view;
        [window orderFront:nil];
        NSURL *url = [NSURL fileURLWithPath:[NSString stringWithUTF8String:argv[1]]];
        [view loadFileURL:url allowingReadAccessToURL:url.URLByDeletingLastPathComponent];
        [NSTimer scheduledTimerWithTimeInterval:0.25 repeats:YES block:^(NSTimer *timer) {
            [view evaluateJavaScript:@"document.documentElement.getAttribute('data-result')" completionHandler:^(id result, NSError *error) {
                if ([result isKindOfClass:NSString.class]) {
                    NSLog(@"%@", result);
                    exit([result hasPrefix:@"PASS"] ? 0 : 1);
                }
            }];
        }];
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 20*NSEC_PER_SEC), dispatch_get_main_queue(), ^{
            NSLog(@"Timed out waiting for Chronicle WebKit checks");
            exit(2);
        });
        [app run];
    }
    return 0;
}
